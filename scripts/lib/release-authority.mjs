// Release planning is an authority projection, not a local risk classifier.
// The live Jira Release Job, PAP-185, and applicable Directives own staging and evidence obligations.
export function resolveReleasePlan(feature) {
  return {
    featureCode: feature?.featureCode ?? null,
    featureId: feature?.featureId ?? null,
    readinessStatus: feature?.readinessStatus ?? null,
    releaseClassification: "UNCLASSIFIED_BY_RETIRED_POLICY",
    classificationSource: "LIVE_JIRA_RELEASE_JOB_AND_PAP_185",
    riskClass: null,
    riskLabel: null,
    riskSignals: [],
    stagingRequirement: "GOVERNED_BY_LIVE_JIRA_RELEASE_JOB",
    stagingRequired: null,
    requiredEvidence: [],
    productionAuthority: "JIRA_JOB_AND_PAP_185_REQUIRED"
  };
}
