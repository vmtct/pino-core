import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function extractCoreVerificationGates(verifyScript) {
  if (typeof verifyScript !== "string") {
    throw new Error("Missing package.json scripts.verify");
  }
  const suffix = " && npm test";
  if (!verifyScript.endsWith(suffix)) {
    throw new Error("Fail-closed: verify must finish with exactly ' && npm test'");
  }
  const gates = verifyScript.slice(0, -suffix.length);
  if (!gates.trim() || /(?:^|\s|&&)npm\s+test(?:\s|$)/.test(gates)) {
    throw new Error("Fail-closed: verify has an empty gate list or additional npm test");
  }
  return gates;
}

function main() {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const command = extractCoreVerificationGates(pkg.scripts?.verify);
  console.log("PAP-1862: Running the exact Core verify gates before its final npm test step.");
  const result = spawnSync(command, {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    stdio: "inherit",
    shell: true,
    env: process.env,
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
