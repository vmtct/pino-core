export const IMPLEMENTABLE_READINESS = new Set(["READY_FOR_IMPLEMENTATION", "IMPLEMENTING"]);
export const INTEGRATED_READINESS = new Set(["LOCAL_INTEGRATED", "STAGING_READY", "PROD_READY", "LIVE"]);

export function dependencySatisfied(requirement, readiness, policy) {
  const allowed = policy?.dependencyRequirements?.[requirement];
  if (!Array.isArray(allowed)) return { satisfied: false, known: false };
  return { satisfied: allowed.includes(readiness), known: true };
}

export function recordedCareRelation(record, projectCode, now = new Date()) {
  if (!record || record.state !== "ACTIVE") {
    return { state: "UNCLAIMED", relation: projectCode ? "AVAILABLE" : "PROJECT_UNKNOWN", requiresLiveRecheck: false };
  }
  const leaseHours = Number(record.leaseHours || 12);
  const heartbeatAt = record.lastHeartbeatAt ? new Date(record.lastHeartbeatAt) : null;
  const heartbeatExpired = !heartbeatAt || Number.isNaN(heartbeatAt.getTime()) || now.getTime() - heartbeatAt.getTime() > leaseHours * 3600_000;
  const sameProject = Boolean(projectCode && record.projectCode === projectCode);
  if (heartbeatExpired) {
    return {
      state: "RECORDED_CARE_RECHECK_REQUIRED",
      relation: sameProject ? "SAME_PROJECT_RECHECK" : "FOREIGN_OR_STALE_RECHECK",
      requiresLiveRecheck: true,
    };
  }
  return {
    state: "ACTIVE_RECORDED",
    relation: sameProject ? "OWNED_BY_THIS_PROJECT" : projectCode ? "FOREIGN_CARE" : "OWNED",
    requiresLiveRecheck: true,
  };
}

export function derivePlannerRow({ feature, featureById, checkpoint = null, careRecord = null, project = null, policy, now = new Date() }) {
  const projectCode = project?.projectCode ?? null;
  const care = recordedCareRelation(careRecord, projectCode, now);
  const dependencies = (feature.dependencies ?? []).map((dependency) => {
    const target = featureById.get(dependency.featureId);
    const readinessStatus = target?.readinessStatus ?? "UNKNOWN";
    const result = dependencySatisfied(dependency.requiredRuntimeState, readinessStatus, policy);
    return {
      featureId: dependency.featureId,
      featureCode: target?.featureCode ?? null,
      requiredRuntimeState: dependency.requiredRuntimeState,
      readinessStatus,
      satisfied: result.satisfied,
      knownRequirement: result.known,
    };
  });
  const dependencyBlockers = dependencies.filter((item) => !item.satisfied);
  const blockers = dependencyBlockers.length ? ["DEPENDENCY_BLOCKED"] : [];
  const advisoryHints = [];
  if (care.relation === "FOREIGN_CARE") advisoryHints.push("FOREIGN_CARE_OBSERVED");
  if (care.state === "RECORDED_CARE_RECHECK_REQUIRED") advisoryHints.push("STALE_CARE_OBSERVED");

  const implementable = IMPLEMENTABLE_READINESS.has(feature.readinessStatus);
  const integrated = INTEGRATED_READINESS.has(feature.readinessStatus);
  let nextAction = "AUDIT_OR_RECONCILE";
  if (["PROPOSAL_ONLY", "APPROVED_NOT_IMPLEMENTATION_READY", "READY_WITH_PREREQUISITES"].includes(feature.readinessStatus)) nextAction = "SPEC_OR_PREREQUISITE_WORK";
  else if (feature.readinessStatus === "RECONSTRUCTED_ONLY" || feature.featureKind === "LEGACY_SNAPSHOT") nextAction = "READ_ONLY_RECONCILE";
  else if (implementable && dependencyBlockers.length) nextAction = "WAIT_FOR_DEPENDENCIES";
  else if (implementable) nextAction = "JIRA_JOB_DIRECTIVES";
  else if (integrated) nextAction = checkpoint?.nextGate && checkpoint.nextGate !== "CLOSED" ? `PROVE_${String(checkpoint.nextGate).toUpperCase()}` : "AUDIT_OR_RECONCILE";

  let score = 0;
  if (project && feature.domain === project.homeDomain) score += Number(policy?.planner?.homeDomainBoost ?? 0);
  if (implementable) score += Number(policy?.planner?.implementationReadyBoost ?? 0);
  if (checkpoint) score += Number(policy?.planner?.checkpointBoost ?? 0);
  if (!dependencyBlockers.length) score += Number(policy?.planner?.dependencyReadyBoost ?? 0);
  if (dependencyBlockers.length) score -= Number(policy?.planner?.dependencyBlockedPenalty ?? 0);

  return {
    featureCode: feature.featureCode,
    featureId: feature.featureId,
    title: feature.title,
    domain: feature.domain,
    featureKind: feature.featureKind,
    readinessStatus: feature.readinessStatus,
    implementationStatus: feature.implementationStatus,
    care,
    careOwner: careRecord?.state === "ACTIVE" ? {
      projectCode: careRecord.projectCode,
      projectName: careRecord.projectName,
      repo: careRecord.repo ?? null,
      branch: careRecord.branch ?? null,
      prNumber: careRecord.prNumber ?? null,
    } : null,
    dependencies,
    blockers,
    advisoryHints,
    checkpoint: checkpoint ? { stage: checkpoint.stage ?? null, nextGate: checkpoint.nextGate ?? null } : null,
    nextAction,
    materialCandidate: null,
    requiresEntryGate: false,
    semanticAuthority: "JIRA_JOB_DIRECTIVES",
    plannerAuthority: "LEGACY_ADVISORY_ONLY",
    score,
  };
}

export function normalizeExactEntry(report) {
  if (!report) return { decision: "FACTS_UNAVAILABLE", reason: "LEGACY_ENTRY_REPORT_UNAVAILABLE", semanticAuthority: "JIRA_JOB_DIRECTIVES", observations: null };
  return {
    decision: "FACTS_ONLY",
    reason: "JIRA_JOB_DIRECTIVES_ARE_SEMANTIC_AUTHORITY",
    semanticAuthority: "JIRA_JOB_DIRECTIVES",
    observations: {
      repository: report.repository ?? null,
      checkpoint: report.checkpoint ?? null,
      care: report.care ?? null,
      drift: report.drift ?? null,
      firstUnprovenGate: report.firstUnprovenGate ?? null,
    },
  };
}
