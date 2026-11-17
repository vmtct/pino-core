import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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


test("PAP-2111 six complete partitions retain fail-closed validation", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const shard = workflow.split("  core-vitest:")[1]?.split("  validate:")[0];
  assert.ok(shard);
  assert.match(shard, /shard: \[1, 2, 3, 4, 5, 6\]/);
  assert.ok(shard.includes("npm test -- --shard=${{ matrix.shard }}/6"));
  assert.ok(shard.includes("fail-fast: false"));
  assert.match(workflow, /needs: \[fast-feedback, core-gates, core-vitest\]/);
  assert.match(workflow, /test "\$FAST_RESULT" = "success"/);
  assert.match(workflow, /test "\$GATES_RESULT" = "success"/);
  assert.match(workflow, /test "\$TESTS_RESULT" = "success"/);
});
