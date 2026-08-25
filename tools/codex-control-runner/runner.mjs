#!/usr/bin/env node

import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const config = {
  repo: process.env.PINO_CODEX_CONTROL_REPO ?? "vmtct/pino-core",
  issue: Number(process.env.PINO_CODEX_CONTROL_ISSUE ?? "53"),
  sessionId:
    process.env.PINO_CODEX_SESSION_ID ??
    "01a02e4e-24d3-72b3-b849-699ab6a19cf9",
  repoPath: resolve(process.env.PINO_CORE_REPO_PATH ?? process.cwd()),
  pollMs: Number(process.env.PINO_CODEX_POLL_MS ?? "20000"),
  ghBin: process.env.GH_BIN ?? "gh",
  codexBin: process.env.CODEX_BIN ?? "codex",
  statePath: resolve(
    process.env.PINO_CODEX_RUNNER_STATE ??
      ".local/codex-control-runner/state.json",
  ),
  logPath: resolve(
    process.env.PINO_CODEX_RUNNER_LOG ??
      ".local/codex-control-runner/runner.log",
  ),
};

if (!Number.isInteger(config.issue) || config.issue <= 0) {
  throw new Error("PINO_CODEX_CONTROL_ISSUE must be a positive integer");
}
if (!Number.isFinite(config.pollMs) || config.pollMs < 5000) {
  throw new Error("PINO_CODEX_POLL_MS must be >= 5000");
}

await mkdir(dirname(config.statePath), { recursive: true });
await mkdir(dirname(config.logPath), { recursive: true });

async function log(message) {
  const line = `${new Date().toISOString()} ${message}\n`;
  process.stdout.write(line);
  await appendFile(config.logPath, line, "utf8").catch(() => {});
}

async function loadState() {
  try {
    return JSON.parse(await readFile(config.statePath, "utf8"));
  } catch {
    return { lastHandledCommentId: 0, lastAttemptCommentId: 0 };
  }
}

async function saveState(state) {
  await writeFile(config.statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function run(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? config.repoPath,
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
      shell: process.platform === "win32",
      windowsHide: true,
      env: process.env,
    });

    let stdout = "";
    let stderr = "";
    if (options.capture) {
      child.stdout?.on("data", (chunk) => (stdout += chunk.toString()));
      child.stderr?.on("data", (chunk) => (stderr += chunk.toString()));
    }

    child.once("error", rejectPromise);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
      } else {
        rejectPromise(
          new Error(
            `${command} exited with code ${code ?? "null"}${signal ? ` signal ${signal}` : ""}${stderr ? `: ${stderr.trim()}` : ""}`,
          ),
        );
      }
    });
  });
}

async function verifyDependencies() {
  await run(config.ghBin, ["auth", "status"], { capture: true });
  await run(config.codexBin, ["--version"], { capture: true });
}

async function fetchComments() {
  const endpoint = `repos/${config.repo}/issues/${config.issue}/comments?per_page=100`;
  const { stdout } = await run(
    config.ghBin,
    ["api", "--paginate", endpoint, "--jq", ".[] | {id,body,html_url}"],
    { capture: true },
  );

  return stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .sort((a, b) => Number(a.id) - Number(b.id));
}

function isGovernorWakeComment(body) {
  if (typeof body !== "string") return false;

  if (/^STATE:\s*DECISION_RESPONSE\s*$/m.test(body)) return true;

  if (
    /^STATE:\s*STATUS\s*$/m.test(body) &&
    /^CHECKPOINT:\s*GOVERNOR_[A-Z0-9_]+\s*$/m.test(body)
  ) {
    return true;
  }

  return false;
}

function latestWakeComment(comments, afterId) {
  return comments
    .filter((comment) => Number(comment.id) > Number(afterId || 0))
    .filter((comment) => isGovernorWakeComment(comment.body))
    .at(-1);
}

function resumePrompt(comment) {
  return [
    `Resume from GitHub issue ${config.repo}#${config.issue}.`,
    `A new Governor control-plane instruction is available at comment ${comment.html_url ?? comment.id}.`,
    "Read the issue body and all comments before acting.",
    "Continue the latest authorized work autonomously within the exact mutation budget in the control plane.",
    "Do not infer authorization beyond a matching DECISION_RESPONSE or explicit Governor safe-work checkpoint.",
    "Post durable STATUS / WAITING_FOR_DECISION / TERMINAL checkpoints back to the issue according to the existing protocol.",
  ].join(" ");
}

async function wakeCodex(comment, state) {
  state.lastAttemptCommentId = Number(comment.id);
  await saveState(state);

  await log(`waking Codex for control comment ${comment.id}`);
  await run(
    config.codexBin,
    [
      "exec",
      "resume",
      config.sessionId,
      resumePrompt(comment),
    ],
    { cwd: config.repoPath, capture: false },
  );

  state.lastHandledCommentId = Number(comment.id);
  await saveState(state);
  await log(`Codex completed control comment ${comment.id}`);
}

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true;
  });
}

await log(
  `starting runner repo=${config.repo} issue=${config.issue} session=${config.sessionId} pollMs=${config.pollMs}`,
);
await verifyDependencies();
await log("dependencies ready");

const state = await loadState();
let retryDelayMs = config.pollMs;

while (!stopping) {
  try {
    const comments = await fetchComments();
    const wake = latestWakeComment(comments, state.lastHandledCommentId);

    if (wake) {
      await wakeCodex(wake, state);
      retryDelayMs = config.pollMs;
    }
  } catch (error) {
    await log(`runner error: ${error instanceof Error ? error.message : String(error)}`);
    retryDelayMs = Math.min(Math.max(retryDelayMs * 2, config.pollMs), 300000);
  }

  if (!stopping) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, retryDelayMs));
  }
}

await log("runner stopped");
