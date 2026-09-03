import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const CODEX_AUDIT_RESULT_SCHEMA_PATH = resolve(here, "..", "contracts", "pre-main-audit-result-v2.schema.json");

export function runCanonicalCodexReview({ reviewerDir, candidateDir, authorityDir, evidenceDir, prompt, codexVersion, codexModel, timeoutMs, outputLastMessagePath }) {
  if (!/^\d+\.\d+\.\d+$/.test(String(codexVersion ?? ""))) throw new Error("Canonical Codex version must be an exact semver");
  if (!/^[A-Za-z0-9._-]+$/.test(String(codexModel ?? ""))) throw new Error("Canonical Codex model identifier is invalid");
  const commonArgs = [
    "-y", `@openai/codex@${codexVersion}`, "exec",
    "--ephemeral", "-s", "read-only",
    "-m", codexModel, "-C", reviewerDir, "--add-dir", candidateDir, "--add-dir", authorityDir, "--add-dir", evidenceDir,
    "--output-last-message", outputLastMessagePath, "--output-schema", CODEX_AUDIT_RESULT_SCHEMA_PATH, "-",
  ];
  let result;
  if (process.platform === "win32") {
    const npxCli = join(dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
    if (!existsSync(npxCli)) return { status: 1, output: `Windows npx CLI was not found at ${npxCli}`, reviewerOutput: "" };
    result = spawnSync(process.execPath, [npxCli, ...commonArgs], executionOptions({ prompt, timeoutMs }));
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
    env: { ...process.env, PINO_AUDIT_ROLE: "INDEPENDENT_PRE_MAIN_REVIEWER" },
  };
}

function normalizeResult(result, outputLastMessagePath) {
  const output = `${result.stdout ?? ""}${result.stderr ? `\n${result.stderr}` : ""}`;
  const reviewerOutput = existsSync(outputLastMessagePath) ? readFileSync(outputLastMessagePath, "utf8") : "";
  if (result.error) return { status: 1, output: `${output}\n${result.error.message}`, reviewerOutput };
  return { status: result.status ?? 1, output, reviewerOutput };
}
