import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const at = (path) => new URL(path, root);

test("H6 quotes expression run-name scalars", () => {
  for (const name of readdirSync(at(".github/workflows/")).filter((v) => v.endsWith(".yml"))) {
    assert.doesNotMatch(readFileSync(at(`.github/workflows/${name}`), "utf8"), /^run-name:\s+\$\{\{/m);
  }
});

test("H6 binds recovery ownership to run attempt", () => {
  const helper = readFileSync(at("scripts/assert-no-unresolved-recovery.sh"), "utf8");
  assert.match(helper, /run_attempt/);
  assert.match(helper, /Workflow attempt:/);
});

test("H6 revalidates Web and evaluator serving identity downstream", () => {
  const flow = readFileSync(at(".github/workflows/pre-ga-production-local-auth-verification.yml"), "utf8");
  const evaluatorAuthority = readFileSync(at("scripts/assert-team-evaluator-authority.sh"), "utf8");
  assert.match(flow, /pino-web-trusted-/);
  assert.match(flow, /assert-team-evaluator-authority\.sh/);
  assert.ok(evaluatorAuthority.includes(String.raw`gsub("\\\\n"; "\n")`));
});
