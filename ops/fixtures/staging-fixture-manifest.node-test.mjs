import test from "node:test";
import assert from "node:assert/strict";
import { planSyntheticStagingFixture } from "./staging-fixture-manifest.mjs";

const input = () => ({
  runId: "staging-platform-20261024",
  environment: "staging",
  targetKind: "disposable-d1",
  sourceSha: "0ae3714005ff2a6db1511437c99b1dfe11e053f0",
  owner: "PAP-970"
});

test("stable namespaced synthetic v7 identities are deterministic and distinct", () => {
  const a = planSyntheticStagingFixture(input());
  const b = planSyntheticStagingFixture(input());
  assert.deepEqual(a, b);
  assert.equal(new Set(Object.values(a.identities)).size, Object.keys(a.identities).length);
  for (const id of Object.values(a.identities)) {
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  }
  assert.equal(a.syntheticContact.parentEmail.endsWith("@example.invalid"), true);
  assert.equal(a.restrictions.mutationAuthorized, false);
  assert.equal(a.restrictions.productionMutation, false);
});

test("different run IDs cannot collide on synthetic IDs or ownership namespace", () => {
  const a = planSyntheticStagingFixture(input());
  const b = planSyntheticStagingFixture({ ...input(), runId: "staging-platform-20261025" });
  assert.notEqual(a.identities.student_active, b.identities.student_active);
  assert.notEqual(a.namespace, b.namespace);
});

test("rejects production, shared staging, unset source SHA or bad owner", () => {
  for (const patch of [
    { environment: "production" }, { targetKind: "shared-staging" },
    { sourceSha: "main" }, { owner: "PAP-879" },
    { runId: "tr41--bad" }, { runId: "../production" }
  ]) assert.throws(() => planSyntheticStagingFixture({ ...input(), ...patch }));
});

test("fixture plan is only data description, with no SQL or destructive command", () => {
  const plan = planSyntheticStagingFixture(input());
  assert.equal(plan.restrictions.seedPolicy, "NO_SEED_WITHOUT_SEPARATE_EXECUTION_ADMISSION");
  assert.equal(plan.restrictions.outbound, "DENY_EMAIL_SMS_ZALO_PAYMENTS");
  assert.equal(plan.restrictions.protectFounderAcceptanceDataset, true);
  assert.equal(plan.restrictions.noPreProductionE2E, true);
  assert.equal(JSON.stringify(plan).includes("DELETE FROM"), false);
  assert.equal(JSON.stringify(plan).includes("INSERT INTO"), false);
});
