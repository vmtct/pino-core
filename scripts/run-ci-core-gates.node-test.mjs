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

test("rejects changed or duplicated npm test sentinel", () => {
  assert.throws(() => extractCoreVerificationGates("npm run lint"), /Fail-closed/);
  assert.throws(() => extractCoreVerificationGates("npm test && npm run lint && npm test"), /Fail-closed/);
  assert.throws(() => extractCoreVerificationGates(null), /Missing/);
});
