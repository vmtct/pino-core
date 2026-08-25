import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..", "..");
const LOCAL_APP_DATA = process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share");
const STATE_DIR = path.join(LOCAL_APP_DATA, "PINO", "codex-control-plane-runner");
const CONFIG_PATH = path.join(STATE_DIR, "config.json");
const STATE_PATH = path.join(STATE_DIR, "state.json");
const PID_PATH = path.join(STATE_DIR, "runner.pid");
const LOCK_PATH = path.join(STATE_DIR, "runner.lock");
const LOG_PATH = path.join(STATE_DIR, "runner.log");

const DEFAULT_CONFIG = Object.freeze({
  repo: "vmtct/pino-core",
  issue: 53,
  pollMs: 20_000,
  repoRoot: DEFAULT_REPO_ROOT,
  execMode: "fresh",
  sessionId: "01a02e4e-24d3-72b3-b849-699ab6a19cf9",
  codexGlobalArgs: [],
  codexExecArgs: [],
  maxRetryMs: 15 * 60_000,
  alertAfterFailures: 3
});

let shuttingDown = false;
let lockHandle = null;

function nowIso() {
  return new Date().toISOString();
}

async function ensureStateDir() {
  await fs.mkdir(STATE_DIR, { recursive: true });
}

async function appendLog(message) {
  await ensureStateDir();
  await fs.appendFile(LOG_PATH, `${nowIso()} ${message}\n`, "utf8");
}

function validateUuid(value, name) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${name} must be a UUID`);
  }
}

function validateConfig(config) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(config.repo)) {
    throw new Error("repo must be owner/name");
  }
  if (!Number.isInteger(config.issue) || config.issue <= 0) {
    throw new Error("issue must be a positive integer");
  }
  if (!Number.isFinite(config.pollMs) || config.pollMs < 10_000) {
    throw new Error("pollMs must be >= 10000");
  }
  if (!Number.isFinite(config.maxRetryMs) || config.maxRetryMs < 60_000) {
    throw new Error("maxRetryMs must be >= 60000");
  }
  if (!Number.isInteger(config.alertAfterFailures) || config.alertAfterFailures < 1) {
    throw new Error("alertAfterFailures must be >= 1");
  }
  if (!Array.isArray(config.codexGlobalArgs) || !config.codexGlobalArgs.every((x) => typeof x === "string")) {
    throw new Error("codexGlobalArgs must be a string array");
  }
  if (!Array.isArray(config.codexExecArgs) || !config.codexExecArgs.every((x) => typeof x === "string")) {
    throw new Error("codexExecArgs must be a string array");
  }
  if (!new Set(["fresh", "resume"]).has(config.execMode)) {
    throw new Error("execMode must be fresh or resume");
  }
  if (config.execMode === "resume") {
    validateUuid(config.sessionId, "sessionId");
  }
}

async function loadJson(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

async function loadConfig() {
  await ensureStateDir();
  const fromFile = await loadJson(CONFIG_PATH, {});
  const config = {
    ...DEFAULT_CONFIG,
    ...fromFile,
    repo: process.env.PINO_CONTROL_REPO || fromFile.repo || DEFAULT_CONFIG.repo,
    issue: Number(process.env.PINO_CONTROL_ISSUE || fromFile.issue || DEFAULT_CONFIG.issue),
    pollMs: Number(process.env.PINO_CONTROL_POLL_MS || fromFile.pollMs || DEFAULT_CONFIG.pollMs),
    repoRoot: process.env.PINO_CORE_REPO_PATH || fromFile.repoRoot || DEFAULT_CONFIG.repoRoot,
    execMode: process.env.PINO_CODEX_EXEC_MODE || fromFile.execMode || DEFAULT_CONFIG.execMode,
    sessionId: process.env.PINO_CODEX_SESSION_ID || fromFile.sessionId || DEFAULT_CONFIG.sessionId
  };
  validateConfig(config);
  return config;
}

async function loadState() {
  return {
    lastHandledActionId: 0,
    pendingActionId: null,
    failureCount: 0,
    nextAttemptAt: null,
    alertPostedForActionId: null,
    ...(await loadJson(STATE_PATH, {}))
  };
}

async function saveState(state) {
  await ensureStateDir();
  const temp = `${STATE_PATH}.tmp`;
  await fs.writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await fs.rename(temp, STATE_PATH);
}

async function acquireLock() {
  await ensureStateDir();
  try {
    lockHandle = await fs.open(LOCK_PATH, "wx");
    await lockHandle.writeFile(`${process.pid}\n`, "utf8");
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const stalePid = Number((await fs.readFile(LOCK_PATH, "utf8").catch(() => "")).trim());
    if (Number.isInteger(stalePid) && stalePid > 0) {
      try {
        process.kill(stalePid, 0);
        throw new Error(`runner already active as PID ${stalePid}`);
      } catch (probeError) {
        if (probeError?.code !== "ESRCH") throw probeError;
      }
    }
    await fs.rm(LOCK_PATH, { force: true });
    lockHandle = await fs.open(LOCK_PATH, "wx");
    await lockHandle.writeFile(`${process.pid}\n`, "utf8");
  }
  await fs.writeFile(PID_PATH, `${process.pid}\n`, "utf8");
}

async function releaseLock() {
  await lockHandle?.close().catch(() => {});
  lockHandle = null;
  await fs.rm(LOCK_PATH, { force: true }).catch(() => {});
  await fs.rm(PID_PATH, { force: true }).catch(() => {});
}

function executable(name) {
  if (process.platform !== "win32") return name;
  if (name === "gh") return "gh.exe";
  if (name === "git") return "git.exe";
  if (name === "node") return "node.exe";
  return name;
}

function spawnCaptured(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable(command), args, {
      cwd: options.cwd,
      env: options.env || process.env,
      shell: process.platform === "win32" && command === "codex",
      windowsHide: true,
      stdio: [options.stdinText === undefined ? "ignore" : "pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 2_000_000) stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 2_000_000) stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
    if (options.stdinText !== undefined) {
      child.stdin.end(options.stdinText);
    }
  });
}

async function requireCommand(command, args = ["--version"]) {
  const result = await spawnCaptured(command, args);
  if (result.code !== 0) throw new Error(`${command} prerequisite failed`);
}

async function ghJson(args) {
  const result = await spawnCaptured("gh", args);
  if (result.code !== 0) throw new Error(`gh command failed with exit ${result.code}`);
  return JSON.parse(result.stdout || "null");
}

async function fetchAllComments(config) {
  const comments = [];
  for (let page = 1; ; page += 1) {
    const endpoint = `repos/${config.repo}/issues/${config.issue}/comments?per_page=100&page=${page}`;
    const batch = await ghJson(["api", "--method", "GET", endpoint]);
    if (!Array.isArray(batch)) throw new Error("unexpected GitHub comments payload");
    comments.push(...batch);
    if (batch.length < 100) break;
  }
  return comments;
}

function isActionableGovernorComment(body = "") {
  if (/^STATE:\s*DECISION_RESPONSE\s*$/im.test(body)) return true;
  if (/^STATE:\s*EXECUTOR_WAKE\s*$/im.test(body)) return true;
  if (/^CHECKPOINT:\s*GOVERNOR_[A-Z0-9_]*AUTHORIZED\s*$/im.test(body)) return true;
  return false;
}

function newestActionable(comments, lastHandledActionId) {
  return comments
    .filter((comment) => Number(comment.id) > Number(lastHandledActionId || 0))
    .filter((comment) => isActionableGovernorComment(comment.body))
    .sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
}

function buildCodexPrompt(config, action) {
  return [
    `You are the PINO production-control Executor.`,
    `GitHub issue ${config.repo}#${config.issue} is the durable control plane and source of truth.`,
    `Runner wake trigger: issue comment id ${action.id}.`,
    `Read the issue body and ALL comments before doing anything.`,
    `Continue only the latest work that is explicitly authorized by the control-plane protocol.`,
    `A matching DECISION_RESPONSE may authorize only its stated mutation budget; never infer broader approval.`,
    `Governor authorization comments may authorize read-only or otherwise explicitly scoped work exactly as written.`,
    `Reconcile canonical production state before any authorized mutation.`,
    `On uncertain mutation outcomes, reconcile before retry.`,
    `If a new product/security/production boundary is needed, post WAITING_FOR_DECISION with a new DECISION_ID and stop.`,
    `Post durable STATUS/TERMINAL comments only as required by issue #${config.issue}; do not flood the issue.`,
    `Never expose secrets, PINs, tokens, cookies, auth headers, or PII.`,
    `If the trigger has already been superseded or fully handled, reconcile the issue and exit without repeating it.`
  ].join("\n");
}

async function runCodex(config, action) {
  const prompt = buildCodexPrompt(config, action);
  const args = [...config.codexGlobalArgs, "exec", ...config.codexExecArgs];
  if (config.execMode === "resume") {
    args.push("resume", config.sessionId, "-");
  } else {
    args.push("-");
  }
  await appendLog(`wake action=${action.id} mode=${config.execMode}`);
  const result = await spawnCaptured("codex", args, { cwd: config.repoRoot, stdinText: prompt });
  await appendLog(`codex exit action=${action.id} code=${result.code} signal=${result.signal || "none"}`);
  return result;
}

async function postRunnerAlert(config, action, failureCount) {
  const body = [
    "STATE: RUNNER_ALERT",
    "WORKFLOW: parent-pin-production-rollout",
    "CHECKPOINT: CODEX_EXECUTOR_WAKE_FAILED",
    "",
    "RESULT:",
    `- Control-plane action comment id ${action.id} could not be completed by the local Codex runner after ${failureCount} attempts.`,
    "- The runner did not grant any new approval and did not expand the mutation budget.",
    "- Inspect the local runner/Codex runtime before relying on unattended execution.",
    "",
    "NEXT:",
    "- Keep the GitHub control plane authoritative.",
    "- Resume or repair the local executor runtime; do not repeat production mutations blindly."
  ].join("\n");
  const result = await spawnCaptured("gh", [
    "api",
    "--method",
    "POST",
    `repos/${config.repo}/issues/${config.issue}/comments`,
    "-f",
    `body=${body}`
  ]);
  if (result.code !== 0) {
    await appendLog(`runner alert post failed action=${action.id}`);
  }
}

function retryDelayMs(failureCount, maxRetryMs) {
  return Math.min(maxRetryMs, 30_000 * 2 ** Math.min(failureCount - 1, 5));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyPrerequisites(config) {
  await requireCommand("node");
  await requireCommand("gh");
  await requireCommand("git");
  await requireCommand("codex");
  const ghAuth = await spawnCaptured("gh", ["auth", "status"]);
  if (ghAuth.code !== 0) throw new Error("gh is not authenticated");
  const root = await spawnCaptured("git", ["rev-parse", "--show-toplevel"], { cwd: config.repoRoot });
  if (root.code !== 0) throw new Error("repoRoot is not a Git repository");
}

async function mainLoop(config) {
  let state = await loadState();
  await appendLog(`runner started repo=${config.repo} issue=${config.issue} mode=${config.execMode}`);

  while (!shuttingDown) {
    try {
      const comments = await fetchAllComments(config);
      const action = newestActionable(comments, state.lastHandledActionId);
      if (!action) {
        await sleep(config.pollMs);
        continue;
      }

      if (!state.pendingActionId || Number(state.pendingActionId) !== Number(action.id)) {
        state.pendingActionId = Number(action.id);
        state.failureCount = 0;
        state.nextAttemptAt = null;
        state.alertPostedForActionId = null;
        await saveState(state);
      }

      if (state.nextAttemptAt && Date.now() < Date.parse(state.nextAttemptAt)) {
        await sleep(Math.min(config.pollMs, Math.max(1_000, Date.parse(state.nextAttemptAt) - Date.now())));
        continue;
      }

      const result = await runCodex(config, action);
      if (result.code === 0) {
        state.lastHandledActionId = Number(action.id);
        state.pendingActionId = null;
        state.failureCount = 0;
        state.nextAttemptAt = null;
        state.alertPostedForActionId = null;
        await saveState(state);
        continue;
      }

      state.failureCount += 1;
      const delay = retryDelayMs(state.failureCount, config.maxRetryMs);
      state.nextAttemptAt = new Date(Date.now() + delay).toISOString();
      if (
        state.failureCount >= config.alertAfterFailures &&
        Number(state.alertPostedForActionId) !== Number(action.id)
      ) {
        await postRunnerAlert(config, action, state.failureCount);
        state.alertPostedForActionId = Number(action.id);
      }
      await saveState(state);
      await sleep(Math.min(config.pollMs, delay));
    } catch (error) {
      await appendLog(`loop error: ${String(error?.message || error)}`);
      await sleep(Math.max(config.pollMs, 30_000));
    }
  }
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await appendLog("runner stopping").catch(() => {});
  await releaseLock();
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
process.on("uncaughtException", async (error) => {
  await appendLog(`uncaughtException: ${String(error?.message || error)}`).catch(() => {});
  await shutdown();
  process.exitCode = 1;
});
process.on("unhandledRejection", async (error) => {
  await appendLog(`unhandledRejection: ${String(error?.message || error)}`).catch(() => {});
  await shutdown();
  process.exitCode = 1;
});

const config = await loadConfig();
await acquireLock();
try {
  await verifyPrerequisites(config);
  await mainLoop(config);
} finally {
  await releaseLock();
}
