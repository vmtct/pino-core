import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const allowedInvoker = "scripts/independent-pre-main-audit.mjs";
const scanRoots = ["scripts", "ops", "tools", ".github"];
const executableExtensions = new Set([".mjs", ".js", ".cjs", ".ts", ".tsx", ".ps1", ".sh", ".yml", ".yaml", ".json"]);
const invocationPatterns = [
  { name: "Codex npm package", regex: /@openai\/codex/i },
  { name: "Codex CLI execution", regex: /^\s*(?:&\s*)?codex(?:\.exe)?\s+(?:exec|review|run)\b/im },
  { name: "Codex child process", regex: /(?:spawn|spawnSync|execFile|execFileSync|spawnCaptured)\s*\([^\n]*["'`]codex(?:\.exe)?["'`]/i },
  { name: "PowerShell Codex execution", regex: /&\s*codex(?:\.exe)?\b/i },
];

const violations = [];
for (const file of ["package.json"]) inspect(join(root, file));
for (const scanRoot of scanRoots) {
  const absolute = join(root, scanRoot);
  if (!existsSync(absolute)) continue;
  for (const path of walk(absolute)) inspect(path);
}

if (violations.length) {
  console.error("Codex reviewer-adapter boundary verification failed:\n");
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}

console.log(`Codex reviewer adapter verified: direct Codex execution is restricted to ${allowedInvoker}.`);
function inspect(path) {
  const relativePath = relative(root, path).replaceAll("\\", "/");
  if (relativePath === allowedInvoker || relativePath === "scripts/verify-codex-audit-only.mjs") return;
  const extension = relativePath.slice(relativePath.lastIndexOf("."));
  if (!executableExtensions.has(extension)) return;
  const content = readFileSync(path, "utf8");
  for (const pattern of invocationPatterns) {
    if (pattern.regex.test(content)) violations.push(`${relativePath}: ${pattern.name} is outside PRE-MAIN audit scope`);
  }
}

function walk(path) {
  if (statSync(path).isFile()) return [path];
  const result = [];
  for (const name of readdirSync(path)) {
    if (["node_modules", ".git", ".wrangler", "dist", "coverage"].includes(name)) continue;
    result.push(...walk(join(path, name)));
  }
  return result;
}
