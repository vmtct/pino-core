import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findCodexInvocationViolations } from "./lib/codex-audit-boundary.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const executableExtensions = new Set([".mjs", ".mts", ".js", ".jsx", ".cjs", ".cts", ".ts", ".tsx", ".ps1", ".sh", ".yml", ".yaml", ".cmd", ".bat", ".py", ".rb", ".php", ".pl", ".lua", ".bash", ".zsh", ".fish", ".java", ".go", ".rs", ".cs", ".fs", ".fsx", ".vb", ".vbs", ".wsf", ".scala", ".kt", ".kts", ".groovy"]);
const excludedDirectories = new Set(["node_modules", ".git", ".wrangler", "dist", "coverage", ".next", ".turbo"]);

const violations = [];
inspect(join(root, "package.json"));
for (const path of walk(root)) inspect(path);

if (violations.length) {
  console.error("Codex reviewer-adapter boundary verification failed:\n");
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}

console.log("Codex reviewer authority verified: process launchers are structurally allowlisted and reviewer execution is confined to the canonical launcher.");
function inspect(path) {
  const relativePath = relative(root, path).replaceAll("\\", "/");
  const dot = relativePath.lastIndexOf(".");
  const extension = dot < 0 ? "" : relativePath.slice(dot).toLowerCase();
  const content = readFileSync(path, "utf8");
  if (!executableExtensions.has(extension) && !content.startsWith("#!")) return;
  for (const violation of findCodexInvocationViolations(relativePath, content)) violations.push(`${relativePath}: ${violation}`);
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
