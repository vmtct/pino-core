import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveReleasePlan, validateFeatureReleasePolicy, validateReleaseRiskPolicy } from "./lib/release-risk.mjs";

const root = resolve(import.meta.dirname, "..");
const registry = JSON.parse(readFileSync(resolve(root, "docs/features/feature-registry.json"), "utf8"));
const policy = JSON.parse(readFileSync(resolve(root, "docs/release-risk-policy.json"), "utf8"));

test("release risk policy fails closed", () => {
  assert.deepEqual(validateReleaseRiskPolicy(policy), []);
  assert.equal(policy.defaultRiskClass, "C");
});

test("unclassified slice resolves to Class C", () => {
  const feature = { featureCode: "X", featureId: "x", readinessStatus: "LOCAL_INTEGRATED" };
  const plan = resolveReleasePlan(feature, policy);
  assert.equal(plan.riskClass, "C");
  assert.equal(plan.classificationSource, "DEFAULT_FAIL_CLOSED");
  assert.equal(plan.stagingRequirement, "FULL_E2E");
});
test("WFM-ONB is explicitly Class C", () => {
  const feature = registry.features.find((row) => row.featureCode === "WFM-ONB");
  const errors = validateFeatureReleasePolicy(feature, policy);
  assert.deepEqual(errors, []);
  const plan = resolveReleasePlan(feature, policy);
  assert.equal(plan.riskClass, "C");
  assert.equal(plan.classificationSource, "EXPLICIT");
  assert.equal(plan.stagingRequirement, "FULL_E2E");
});

test("Class B cannot carry a Class C signal", () => {
  const feature = {
    readinessStatus: "LOCAL_INTEGRATED",
    releasePolicy: {
      riskClass: "B",
      riskSignals: ["AUTHN_OR_AUTHZ"],
      rationale: "test"
    }
  };
  assert.match(validateFeatureReleasePolicy(feature, policy).join("\n"), /requires at least Class C/);
});

test("release-ready states require explicit classification", () => {
  const feature = { readinessStatus: "PROD_READY" };
  assert.match(validateFeatureReleasePolicy(feature, policy).join("\n"), /explicit releasePolicy/);
});

test("Class A explicitly skips staging while keeping production authority explicit", () => {
  const feature = {
    readinessStatus: "LOCAL_INTEGRATED",
    releasePolicy: { riskClass: "A", riskSignals: ["STATIC_OR_READ_ONLY"], rationale: "read-only" }
  };
  assert.deepEqual(validateFeatureReleasePolicy(feature, policy), []);
  const plan = resolveReleasePlan(feature, policy);
  assert.equal(plan.stagingRequirement, "NONE");
  assert.equal(plan.stagingRequired, false);
  assert.equal(plan.productionAuthority, "JIRA_JOB_AND_PAP_185_REQUIRED");
});

test("tampering with a Class C safety floor is rejected", () => {
  const weakened = structuredClone(policy);
  weakened.classes.C.stagingRequirement = "NONE";
  weakened.classes.C.requiredEvidence = ["CI_PASS"];
  assert.match(validateReleaseRiskPolicy(weakened).join("\n"), /Class C stagingRequirement must be FULL_E2E/);
  assert.match(validateReleaseRiskPolicy(weakened).join("\n"), /Class C missing required evidence FULL_STAGING_E2E/);
});

test("tampering with canonical signal floors is rejected", () => {
  const weakened = structuredClone(policy);
  weakened.signals.AUTHN_OR_AUTHZ.minimumRiskClass = "A";
  assert.match(validateReleaseRiskPolicy(weakened).join("\n"), /AUTHN_OR_AUTHZ: minimumRiskClass must be C/);
});

test("Class B requires only ephemeral staging smoke", () => {
  const feature = {
    readinessStatus: "LOCAL_INTEGRATED",
    releasePolicy: { riskClass: "B", riskSignals: ["BOUNDED_RUNTIME_MUTATION"], rationale: "bounded mutation" }
  };
  assert.deepEqual(validateFeatureReleasePolicy(feature, policy), []);
  assert.equal(resolveReleasePlan(feature, policy).stagingRequirement, "EPHEMERAL_SMOKE");
});


test("release safety profile never grants Production authority", () => {
  assert.equal(policy.authority, "PAP-185");
  const plan = resolveReleasePlan({ featureCode: "X", featureId: "x", readinessStatus: "LOCAL_INTEGRATED" }, policy);
  assert.equal(plan.productionAuthority, "JIRA_JOB_AND_PAP_185_REQUIRED");
});

test("active approved authority paths do not reinstate PLT-RELEASE semantic authority", () => {
  const forbidden = [
    new RegExp("Production promotion remains governed by .*PLT-RELEASE", "i"),
    new RegExp("Production remains governed separately by PLT-RELEASE", "i"),
    new RegExp("Production deployment remains owned by PLT-RELEASE", "i"),
    new RegExp("normal .*PLT-RELEASE.* authority", "i"),
    new RegExp("under `PLT-RELEASE`", "i"),
    new RegExp("PLT-RELEASE Class [ABC]", "i"),
    new RegExp("PLT-RELEASE owns", "i"),
    new RegExp("canonical PLT-RELEASE classifier", "i"),
    new RegExp("classification must be produced by PLT-RELEASE", "i"),
    new RegExp("registered as canonical governance authority", "i")
  ];
  for (const feature of registry.features.filter((item) => item.specStatus === "APPROVED")) {
    const activePaths = [feature.specPath, feature.handoffPath, ...(feature.supplementalPaths ?? [])].filter(Boolean);
    for (const rel of new Set(activePaths)) {
      if (rel.includes("/audits/") || rel.includes("/governance/approvals/")) continue;
      const body = readFileSync(resolve(root, rel), "utf8");
      for (const pattern of forbidden) assert.doesNotMatch(body, pattern, feature.featureCode + ": " + rel);
    }
  }
});
