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

test("Open Studio staging checks out trusted authority helpers before the governed gate", () => {
  const flow = readFileSync(at(".github/workflows/open-studio-core-staging-deploy.yml"), "utf8");
  const helperCheckout = flow.indexOf("- name: Check out workflow authority helpers");
  const gate = flow.indexOf("- name: Validate governed staging request");
  const helperCall = flow.indexOf('bash scripts/assert-team-staging-authority.sh "$team_staging_run_id" "$team_sha"');
  const exactCheckout = flow.indexOf("- name: Check out exact reviewed Core SHA");
  const nodeSetup = flow.indexOf("- name: Set up Node.js", exactCheckout);

  assert.ok(helperCheckout >= 0, "trusted workflow-source checkout is required");
  assert.ok(gate > helperCheckout, "trusted checkout must happen before the governed gate");
  assert.ok(helperCall > gate, "Team authority helper must run only after trusted checkout");
  assert.ok(exactCheckout > helperCall, "requested exact Core SHA checkout must remain post-gate");

  const trustedCheckout = flow.slice(helperCheckout, gate);
  assert.match(trustedCheckout, /ref:\s+\$\{\{ github\.sha \}\}/);
  assert.match(trustedCheckout, /persist-credentials:\s+false/);

  assert.ok(nodeSetup > exactCheckout, "exact checkout block must be bounded before Node setup");
  const reviewedCheckout = flow.slice(exactCheckout, nodeSetup);
  assert.match(reviewedCheckout, /ref:\s+\$\{\{ steps\.gate\.outputs\.core_sha \}\}/);
  assert.match(reviewedCheckout, /persist-credentials:\s+false/);
});
