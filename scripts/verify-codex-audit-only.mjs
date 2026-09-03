import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findCodexInvocationViolations } from "./lib/codex-audit-boundary.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const allowedInvoker = "scripts/independent-pre-main-audit.mjs";
const executableExtensions = new Set([".mjs", ".js", ".cjs", ".ts", ".tsx", ".ps1", ".sh", ".yml", ".yaml", ".cmd", ".bat", ".py"]);
const excludedDirectories = new Set(["node_modules", ".git", ".wrangler", "dist", "coverage", ".next", ".turbo"]);

const violations = [];
inspect(join(root, "package.json"));
for (const path of walk(root)) inspect(path);

if (violations.length) {
  console.error("Codex reviewer-adapter boundary verification failed:\n");
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}

console.log(`Codex reviewer adapter verified: direct Codex execution is restricted to ${allowedInvoker}.`);
function inspect(path) {
  const relativePath = relative(root, path).replaceAll("\\", "/");
  if (relativePath === "scripts/verify-codex-audit-only.mjs") return;
  const extension = relativePath.slice(relativePath.lastIndexOf("."));
  if (!executableExtensions.has(extension)) return;
  const content = readFileSync(path, "utf8");
  for (const violation of findCodexInvocationViolations(relativePath, content)) {
    if (relativePath === allowedInvoker && ["Canonical PRE-MAIN Codex reviewer invocation", "Dynamic child-process command prevents proving Codex confinement"].includes(violation)) continue;
    violations.push(`${relativePath}: ${violation}`);
  }
}

function walk(path) {
  if (statSync(path).isFile()) return [path];
  const result = [];
  for (const name of readdirSync(path)) {
    if (excludedDirectories.has(name)) continue;
    result.push(...walk(join(path, name)));
  }
  return result;
}
