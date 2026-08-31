export function resolveAllowedMode(readiness) {
  if (["PROPOSAL_ONLY", "FOUNDER_REVIEW"].includes(readiness)) return "PROTOTYPE_OR_SPEC_WORK";
  if (["APPROVED_NOT_IMPLEMENTATION_READY", "READY_WITH_PREREQUISITES"].includes(readiness)) return "SPEC_OR_PREREQUISITE_WORK";
  if (["READY_FOR_IMPLEMENTATION", "IMPLEMENTING"].includes(readiness)) return "IMPLEMENT";
  if (["PROD_READY"].includes(readiness)) return "RELEASE_PREP";
  return "AUDIT_OR_RECONCILE";
}

export function resolveImplementationAuthority(feature, allowedMode, { care, drift, staleEvidence = [] }) {
  if (feature.featureKind === "LEGACY_SNAPSHOT" || feature.readinessStatus === "RECONSTRUCTED_ONLY") {
    return {
      status: "BLOCKED",
      blockers: ["LEGACY_OR_RECONSTRUCTED"],
      reason: "Historical/reconstructed evidence is not implementation authority; reconcile to a canonical implementation slice before material implementation.",
    };
  }

  if (allowedMode !== "IMPLEMENT") {
    return {
      status: "NOT_APPLICABLE",
      blockers: [],
      reason: `Current mode is ${allowedMode}; implementation authority is not being granted.`,
    };
  }
  const blockers = [];
  if (care?.materialEditGuard !== "PASS") blockers.push(`CARE_${care?.materialEditGuard ?? "UNKNOWN"}`);
  if (["AGENT_RECONCILE", "HUMAN_REVIEW"].includes(drift?.action)) blockers.push(`DRIFT_${drift.action}`);
  if (staleEvidence.length > 0) blockers.push("STALE_EVIDENCE");

  if (blockers.length > 0) {
    return {
      status: "BLOCKED",
      blockers,
      reason: `Implementation-ready registry state exists, but entry safety is unresolved: ${blockers.join(", ")}.`,
    };
  }

  return {
    status: "AUTHORIZED",
    blockers: [],
    reason: "Canonical readiness and entry safety checks permit implementation.",
  };
}
