import test from "node:test";
import assert from "node:assert/strict";
import { resolveReleasePlan } from "./lib/release-authority.mjs";

test("an unmarked feature does not get a locally inferred risk class or staging gate", () => {
  const plan = resolveReleasePlan({ featureCode: "WFM-DUTY", featureId: "workforce-staff-duty-lifecycle", readinessStatus: "IMPLEMENTING" });
  assert.equal(plan.releaseClassification, "UNCLASSIFIED_BY_RETIRED_POLICY");
  assert.equal(plan.classificationSource, "LIVE_JIRA_RELEASE_JOB_AND_PAP_185");
  assert.equal(plan.riskClass, null);
  assert.equal(plan.stagingRequirement, "GOVERNED_BY_LIVE_JIRA_RELEASE_JOB");
  assert.equal(plan.stagingRequired, null);
  assert.deepEqual(plan.requiredEvidence, []);
});

test("legacy feature metadata cannot override the live release-authority source", () => {
  const feature = { featureCode: "X", featureId: "x", readinessStatus: "PROD_READY", releasePolicy: { riskClass: "A", riskSignals: ["STATIC_OR_READ_ONLY"] } };
  const plan = resolveReleasePlan(feature);
  assert.equal(plan.riskClass, null);
  assert.equal(plan.classificationSource, "LIVE_JIRA_RELEASE_JOB_AND_PAP_185");
  assert.equal(plan.productionAuthority, "JIRA_JOB_AND_PAP_185_REQUIRED");
});

test("authority projection keeps staging obligations unspecified until the live job supplies them", () => {
  const plan = resolveReleasePlan({ featureCode: "X", readinessStatus: "PROD_READY" });
  assert.equal(plan.stagingRequired, null);
  assert.equal(plan.stagingRequirement, "GOVERNED_BY_LIVE_JIRA_RELEASE_JOB");
  assert.equal(plan.productionAuthority, "JIRA_JOB_AND_PAP_185_REQUIRED");
});
