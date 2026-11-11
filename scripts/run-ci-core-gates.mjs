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
  // PAP-1862: emit the canonical verify gates; native CI bash executes them.
  // Do not introduce a process-launch capability outside structural authority.
  console.error("PAP-1862: Emitting all original Core verify gates before its final npm test step.");
  process.stdout.write(`${command}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
