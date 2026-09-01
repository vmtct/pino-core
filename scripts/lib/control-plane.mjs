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
  const blockers = [];
  if (dependencyBlockers.length) blockers.push("DEPENDENCY_BLOCKED");
  if (care.relation === "FOREIGN_CARE") blockers.push("FOREIGN_CARE");
  if (care.state === "RECORDED_CARE_RECHECK_REQUIRED") blockers.push("CARE_RECHECK_REQUIRED");

  const implementable = IMPLEMENTABLE_READINESS.has(feature.readinessStatus);
  const integrated = INTEGRATED_READINESS.has(feature.readinessStatus);
  const mergeReady = careRecord?.state === "ACTIVE" && careRecord?.handoff?.state === "MERGE_READY";
  let nextAction = "AUDIT_OR_RECONCILE";
  let materialCandidate = false;
  if (mergeReady) {
    nextAction = "CONTROL_TOWER_MERGE_QUEUE";
  } else if (["PROPOSAL_ONLY", "APPROVED_NOT_IMPLEMENTATION_READY", "READY_WITH_PREREQUISITES"].includes(feature.readinessStatus)) {
    nextAction = "SPEC_OR_PREREQUISITE_WORK";
  } else if (feature.readinessStatus === "RECONSTRUCTED_ONLY" || feature.featureKind === "LEGACY_SNAPSHOT") {
    nextAction = "READ_ONLY_RECONCILE";
  } else if (implementable && dependencyBlockers.length) {
    nextAction = "WAIT_FOR_DEPENDENCIES";
  } else if (implementable && care.relation === "FOREIGN_CARE") {
    nextAction = "DEPENDENCY_SUPPORT_OR_AUDIT_ONLY";
  } else if (implementable && care.state === "UNCLAIMED") {
    nextAction = "CLAIM_THEN_ENTER";
    materialCandidate = true;
  } else if (implementable && care.relation === "OWNED_BY_THIS_PROJECT") {
    nextAction = "ENTER_AND_CONTINUE";
    materialCandidate = true;
  } else if (implementable && care.requiresLiveRecheck) {
    nextAction = "RECHECK_CARE_THEN_ENTER";
    materialCandidate = true;
  } else if (integrated) {
    nextAction = checkpoint?.nextGate && checkpoint.nextGate !== "CLOSED" ? `PROVE_${String(checkpoint.nextGate).toUpperCase()}` : "AUDIT_OR_RECONCILE";
  }

  let score = 0;
  if (project && feature.domain === project.homeDomain) score += Number(policy?.planner?.homeDomainBoost ?? 0);
  if (care.relation === "OWNED_BY_THIS_PROJECT") score += Number(policy?.planner?.sameProjectCareBoost ?? 0);
  if (implementable) score += Number(policy?.planner?.implementationReadyBoost ?? 0);
  if (checkpoint) score += Number(policy?.planner?.checkpointBoost ?? 0);
  if (!dependencyBlockers.length) score += Number(policy?.planner?.dependencyReadyBoost ?? 0);
  if (care.relation === "FOREIGN_CARE") score -= Number(policy?.planner?.foreignCarePenalty ?? 0);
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
    checkpoint: checkpoint ? { stage: checkpoint.stage ?? null, nextGate: checkpoint.nextGate ?? null } : null,
    mergeReady,
    nextAction,
    materialCandidate,
    requiresEntryGate: true,
    plannerAuthority: "ADVISORY_ONLY",
    score,
  };
}

export function normalizeExactEntry(report) {
  if (!report) return { decision: "BLOCKED", reason: "ENTRY_REPORT_MISSING" };
  if (report.drift?.action === "HUMAN_REVIEW") return { decision: "HUMAN_REVIEW", reason: "DESTRUCTIVE_OR_AMBIGUOUS_DRIFT" };
  if (report.care?.materialEditGuard !== "PASS") return { decision: "BLOCKED", reason: `CARE_${report.care?.materialEditGuard ?? "UNKNOWN"}` };
  if (report.drift?.action === "AGENT_RECONCILE") return { decision: "RECONCILE_REQUIRED", reason: "CONTRACT_DRIFT" };
  if (report.implementationAuthority?.status === "AUTHORIZED") return { decision: "IMPLEMENTATION_ALLOWED", reason: "PLT_ENTRY_AUTHORIZED" };
  return { decision: "AUDIT_OR_RECONCILE_ONLY", reason: report.implementationAuthority?.reason ?? report.allowedMode ?? "ENTRY_NOT_IMPLEMENTATION_AUTHORITY" };
}
