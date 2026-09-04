import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const CODEX_AUDIT_RESULT_SCHEMA_PATH = resolve(here, "..", "contracts", "pre-main-audit-result-v2.schema.json");

export function runCanonicalCodexReview({ reviewerDir, candidateDir, authorityDir, evidenceDir, prompt, codexVersion, codexModel, timeoutMs, outputLastMessagePath }) {
  if (!/^\d+\.\d+\.\d+$/.test(String(codexVersion ?? ""))) throw new Error("Canonical Codex version must be an exact semver");
  if (!/^[A-Za-z0-9._-]+$/.test(String(codexModel ?? ""))) throw new Error("Canonical Codex model identifier is invalid");
  const commonArgs = [
    "exec",
    "--ephemeral", "-s", "read-only",
    "-m", codexModel, "-C", reviewerDir, "--add-dir", candidateDir, "--add-dir", authorityDir, "--add-dir", evidenceDir,
    "--output-last-message", outputLastMessagePath, "--output-schema", CODEX_AUDIT_RESULT_SCHEMA_PATH, "-",
  ];
  let result;
  if (process.platform === "win32") {
    const trustedHome = userInfo().homedir;
    const packageRoot = join(trustedHome, "AppData", "Roaming", "npm", "node_modules", "@openai", "codex");
    const packageJsonPath = join(packageRoot, "package.json");
    const codexEntrypoint = join(packageRoot, "bin", "codex.js");
    if (!existsSync(packageJsonPath) || !existsSync(codexEntrypoint)) return { status: 1, output: "CODEX_AUTOMATED_ADAPTER_UNAVAILABLE: canonical installed Codex package is missing", reviewerOutput: "" };
    let installedVersion;
    try { installedVersion = JSON.parse(readFileSync(packageJsonPath, "utf8")).version; } catch { return { status: 1, output: "CODEX_AUTOMATED_ADAPTER_UNAVAILABLE: canonical installed Codex package metadata is invalid", reviewerOutput: "" }; }
    if (installedVersion !== codexVersion) return { status: 1, output: `CODEX_AUTOMATED_ADAPTER_UNAVAILABLE: installed Codex ${installedVersion ?? "unknown"} does not match ${codexVersion}`, reviewerOutput: "" };
    result = spawnSync(process.execPath, [codexEntrypoint, ...commonArgs], executionOptions({ prompt, timeoutMs }));
  } else {
    return { status: 1, output: "CODEX_AUTOMATED_ADAPTER_UNSUPPORTED: authoritative automated Codex review currently requires the trusted Windows direct-node+npx-cli launcher", reviewerOutput: "" };
  }
  return normalizeResult(result, outputLastMessagePath);
}

function executionOptions({ prompt, timeoutMs }) {
  return {
    input: prompt,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    env: buildReviewerEnv(process.env),
  };
}

export function buildReviewerEnv(source, { nodeExecPath = process.execPath, home = userInfo().homedir } = {}) {
  const driveRoot = parse(nodeExecPath).root;
  const windowsRoot = join(driveRoot, "Windows");
  const trustedPath = [
    dirname(nodeExecPath),
    join(windowsRoot, "System32"),
    join(windowsRoot, "System32", "WindowsPowerShell", "v1.0"),
    join(driveRoot, "Program Files", "Git", "cmd"),
  ].filter((path) => existsSync(path)).join(";");
  const localAppData = join(home, "AppData", "Local");
  const env = {
    PINO_AUDIT_ROLE: "INDEPENDENT_PRE_MAIN_REVIEWER",
    SystemRoot: windowsRoot, WINDIR: windowsRoot, COMSPEC: join(windowsRoot, "System32", "cmd.exe"),
    TEMP: join(localAppData, "Temp"), TMP: join(localAppData, "Temp"), USERPROFILE: home, HOME: home,
    PATH: trustedPath, PATHEXT: ".COM;.EXE;.BAT;.CMD", APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: localAppData,
  };
  if (source.OPENAI_API_KEY != null) env.OPENAI_API_KEY = source.OPENAI_API_KEY;
  return env;
}

function normalizeResult(result, outputLastMessagePath) {
  const output = `${result.stdout ?? ""}${result.stderr ? `\n${result.stderr}` : ""}`;
  const reviewerOutput = existsSync(outputLastMessagePath) ? readFileSync(outputLastMessagePath, "utf8") : "";
  if (result.error) return { status: 1, output: `${output}\n${result.error.message}`, reviewerOutput };
  return { status: result.status ?? 1, output, reviewerOutput };
}
