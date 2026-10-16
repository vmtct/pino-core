import test from "node:test";
import assert from "node:assert/strict";
import { resolveReleasePlan, validateFeatureReleasePolicy, validateReleaseRiskPolicy } from "./lib/release-risk.mjs";

test("legacy risk policy no longer classifies an unmarked feature or infers staging", () => {
  const plan = resolveReleasePlan({ featureCode: "WFM-DUTY", featureId: "workforce-staff-duty-lifecycle", readinessStatus: "IMPLEMENTING" });
  assert.equal(plan.releaseClassification, "UNCLASSIFIED_BY_RETIRED_POLICY");
  assert.equal(plan.classificationSource, "RETIRED_LEGACY_CLASSIFIER");
  assert.equal(plan.riskClass, null);
  assert.equal(plan.stagingRequirement, "GOVERNED_BY_LIVE_JIRA_RELEASE_JOB");
  assert.equal(plan.stagingRequired, null);
  assert.deepEqual(plan.requiredEvidence, []);
});

test("legacy release metadata is inert and cannot override the live authority model", () => {
  const feature = { featureCode: "X", featureId: "x", readinessStatus: "PROD_READY", releasePolicy: { riskClass: "A", riskSignals: ["STATIC_OR_READ_ONLY"], rationale: "legacy value" } };
  assert.deepEqual(validateFeatureReleasePolicy(feature, {}), []);
  const plan = resolveReleasePlan(feature, { defaultRiskClass: "C" });
  assert.equal(plan.riskClass, null);
  assert.equal(plan.classificationSource, "RETIRED_LEGACY_CLASSIFIER");
  assert.equal(plan.productionAuthority, "JIRA_JOB_AND_PAP_185_REQUIRED");
});

test("malformed or absent legacy policy cannot synthesize Class C", () => {
  for (const legacyPolicy of [null, {}, { defaultRiskClass: "C", classes: {} }]) {
    assert.deepEqual(validateReleaseRiskPolicy(legacyPolicy), []);
    const plan = resolveReleasePlan({ featureCode: "X" }, legacyPolicy);
    assert.equal(plan.riskClass, null);
    assert.equal(plan.stagingRequired, null);
  }
});

test("retiring the classifier does not grant Production authority", () => {
  const plan = resolveReleasePlan({ featureCode: "X", readinessStatus: "PROD_READY" });
  assert.equal(plan.productionAuthority, "JIRA_JOB_AND_PAP_185_REQUIRED");
  assert.equal(plan.stagingRequirement, "GOVERNED_BY_LIVE_JIRA_RELEASE_JOB");
});
