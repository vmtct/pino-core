// Legacy Class A/B/C classifier retired under PAP-612.
// Release readiness and Production authority are owned by the live Jira Release Job,
// PAP-185, and applicable active Directives. This helper must never invent staging gates.
export function validateReleaseRiskPolicy(_policy) {
  return [];
}

export function validateFeatureReleasePolicy(_feature, _policy) {
  return [];
}

export function resolveReleasePlan(feature, _legacyPolicy = null) {
  return {
    featureCode: feature?.featureCode ?? null,
    featureId: feature?.featureId ?? null,
    readinessStatus: feature?.readinessStatus ?? null,
    releaseClassification: "UNCLASSIFIED_BY_RETIRED_POLICY",
    classificationSource: "RETIRED_LEGACY_CLASSIFIER",
    riskClass: null,
    riskLabel: null,
    riskSignals: [],
    stagingRequirement: "GOVERNED_BY_LIVE_JIRA_RELEASE_JOB",
    stagingRequired: null,
    requiredEvidence: [],
    productionAuthority: "JIRA_JOB_AND_PAP_185_REQUIRED"
  };
}

export function riskOrder(_riskClass) {
  return 0;
}
