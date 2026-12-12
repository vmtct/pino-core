import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { extractCoreVerificationGates } from "./run-ci-core-gates.mjs";

test("derives the complete non-Vitest gates from the canonical verify script", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const gates = extractCoreVerificationGates(pkg.scripts.verify);
  // PAP-1862: splitting Vitest must not drop/reorder any original verify gate.
  assert.equal(`${gates} && npm test`, pkg.scripts.verify);
  assert.ok(gates.startsWith("npm run lint && npm run typecheck"));
  assert.ok(gates.includes("npm run verify:migrations:portable"));
  assert.ok(gates.includes("npm run verify:runtime-config"));
  assert.ok(gates.includes("npm run verify:access-registry-control-plane-v2"));
  assert.ok(!gates.endsWith("npm test"));
});

test("PAP-1864 fast feedback is required by fail-closed full validate", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const fast = workflow.split("  fast-feedback:")[1]?.split("  core-gates:")[0];
  assert.ok(fast, "fast-feedback job missing");
  for (const check of ["npm ci", "npm run types", "npm run lint", "npm run typecheck", "npm run verify:reviewer-adapters"]) {
    assert.ok(fast.includes(check), `missing fast check: ${check}`);
  }
  assert.ok(!fast.includes("npm test"), "fast lane must not replace the full Vitest gate");
  assert.match(workflow, /needs: \[fast-feedback, core-gates, core-vitest\]/);
  assert.match(workflow, /FAST_RESULT: \$\{\{ needs\.fast-feedback\.result \}\}/);
  assert.match(workflow, /test "\$FAST_RESULT" = "success"/);
});

test("rejects changed or duplicated npm test sentinel", () => {
  assert.throws(() => extractCoreVerificationGates("npm run lint"), /Fail-closed/);
  assert.throws(() => extractCoreVerificationGates("npm test && npm run lint && npm test"), /Fail-closed/);
  assert.throws(() => extractCoreVerificationGates(null), /Missing/);
});

test("PAP-2697: canonical CI includes every CD V2 suite exactly once", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const suites = [
    "scripts/production-authority/core-cd-v2.node-test.mjs",
    "scripts/production-authority/core-cd-v2-integrated.node-test.mjs",
    "scripts/production-authority/core-cd-v2-trusted.node-test.mjs",
    "scripts/production-authority/core-cd-v2-execution.node-test.mjs",
    "scripts/production-authority/core-cd-v2-bootstrap-adapter.node-test.mjs",
    "scripts/production-authority/core-cd-v2-m4a-native-preflight.node-test.mjs",
    "scripts/production-authority/core-cd-v2-m4b-operator-abi.node-test.mjs",
    "scripts/production-authority/core-cd-v2-m4c-submission-claim.node-test.mjs",
  ];
  // Require every CD V2 suite in the source directory, not just a fixed list
  // that can silently become stale when a new protected control is added.
  const directory = new URL("../scripts/production-authority/", import.meta.url);
  const discovered = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^core-cd-v2.*\.node-test\.mjs$/.test(entry.name))
    .map((entry) => "scripts/production-authority/" + entry.name)
    .sort();
  assert.deepEqual([...suites].sort(), discovered, "CD V2 canonical test census drift");
  const gate = ["node --test --test-concurrency=1", ...suites].join(" ");
  const commands = extractCoreVerificationGates(pkg.scripts.verify).split(" && ");
  assert.deepEqual(
    commands.filter((command) => command.includes("core-cd-v2")),
    [gate],
    "PAP-2697 CD V2 suites must be one mandatory canonical gate",
  );
  assert.equal(commands.at(-1), gate, "CD V2 gate must precede the final Vitest sentinel");
  for (const suite of suites) {
    assert.equal(pkg.scripts.verify.split(suite).length - 1, 1, suite);
    assert.ok(readFileSync(new URL("../" + suite, import.meta.url), "utf8").length > 0, suite);
  }
});
