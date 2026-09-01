const PASS_COUNT_BY_RISK = Object.freeze({ STANDARD: 1, ELEVATED: 2, CRITICAL: 3 });
const ALLOWED_CHECK_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

export function validateMergeReadyAudit(audit, { featureCode, featureId, repo }) {
  const failures = [];
  const expectedPasses = PASS_COUNT_BY_RISK[audit?.risk] ?? null;
  if (audit?.verdict !== "PASS") failures.push("AUDIT_NOT_PASS");
  if (audit?.auditState !== "COMPLETED") failures.push("AUDIT_NOT_COMPLETED");
  if (audit?.mergeAuthoritative !== true) failures.push("AUDIT_NOT_MERGE_AUTHORITATIVE");
  if (audit?.featureCode !== featureCode || audit?.featureId !== featureId) failures.push("AUDIT_FEATURE_MISMATCH");
  if (audit?.repoName !== String(repo || "").split("/").at(-1)) failures.push("AUDIT_REPOSITORY_MISMATCH");
  if (!sha(audit?.candidateSha) || !sha(audit?.mainSha) || !sha(audit?.authoritySha)) failures.push("AUDIT_SHA_INVALID");
  if ((audit?.drift?.staleReasons ?? []).length) failures.push("AUDIT_STALE");
  if (audit?.manualAudit?.required) failures.push("MANUAL_AUDIT_PENDING");
  if (!audit?.candidateProof?.workingTreeEqualsTarget || !audit?.candidateProof?.syntheticPatchStable || !audit?.candidateProof?.syntheticStatusStable) failures.push("AUDIT_CANDIDATE_PROOF_INVALID");
  if (!audit?.tamperProof?.authorityUntampered || !audit?.tamperProof?.targetCleanAfter || audit?.tamperProof?.targetHeadAfter !== audit?.candidateSha) failures.push("AUDIT_TAMPER_PROOF_INVALID");
  if (!expectedPasses || (audit?.passResults ?? []).length !== expectedPasses) failures.push("AUDIT_PASS_COUNT_INVALID");
  if ((audit?.passResults ?? []).some((item) => item.verdict !== "PASS" || item.p0 !== 0 || item.p1 !== 0)) failures.push("AUDIT_PASS_RESULT_INVALID");
  return failures;
}
export function validateMergeReadyLive({ audit, pr, targetMainSha, coreMainSha, checkRuns = [], requiredCheckNames = [] }) {
  const blockers = [];
  if (pr?.state !== "open") blockers.push("PR_NOT_OPEN");
  if (pr?.draft) blockers.push("PR_IS_DRAFT");
  if (pr?.mergeable !== true) blockers.push("PR_NOT_MERGEABLE");
  if (pr?.head?.sha !== audit?.candidateSha) blockers.push("PR_HEAD_MOVED");
  if (pr?.base?.ref !== "main") blockers.push("PR_BASE_NOT_MAIN");
  if (targetMainSha !== audit?.mainSha) blockers.push("TARGET_MAIN_MOVED_AFTER_AUDIT");
  if (coreMainSha !== audit?.authoritySha) blockers.push("CORE_AUTHORITY_MOVED_AFTER_AUDIT");
  if (!checkRuns.length) blockers.push("EXACT_HEAD_CI_UNRESOLVED");
  if (checkRuns.some((item) => item.status !== "completed" || !ALLOWED_CHECK_CONCLUSIONS.has(item.conclusion))) blockers.push("EXACT_HEAD_CI_NOT_GREEN");
  if (!requiredCheckNames.length) blockers.push("EXACT_HEAD_CI_POLICY_UNRESOLVED");
  for (const name of requiredCheckNames) {
    const matches = checkRuns.filter((item) => item.name === name);
    if (!matches.length) blockers.push(`REQUIRED_CI_CHECK_MISSING:${name}`);
    else if (matches.some((item) => item.status !== "completed" || item.conclusion !== "success")) blockers.push(`REQUIRED_CI_CHECK_NOT_GREEN:${name}`);
  }
  return blockers;
}

export function buildMergeReadyHandoff({ audit, checkRuns = [], prUrl = null, now = new Date() }) {
  const reviewers = [...new Set((audit.passResults ?? []).map((item) => item.reviewer ?? "CODEX"))];
  return {
    schemaVersion: 1,
    state: "MERGE_READY",
    target: "CONTROL_TOWER_MERGE_QUEUE",
    queuedAt: now.toISOString(),
    candidateSha: audit.candidateSha,
    targetMainSha: audit.mainSha,
    authoritySha: audit.authoritySha,
    auditRisk: audit.risk,
    auditPassKinds: (audit.passResults ?? []).map((item) => item.passKind),
    auditReviewers: reviewers,
    auditSource: reviewers.length === 1 ? reviewers[0] : "MIXED",
    auditSourcePatchId: audit.candidateProof?.sourcePatchId ?? null,
    prUrl,
    ciChecks: checkRuns.map((item) => ({ name: item.name, status: item.status, conclusion: item.conclusion })),
  };
}
export function evaluateQueuedHandoff({ record, pr, targetMainSha, coreMainSha, checkRuns = [], requiredCheckNames = [] }) {
  const handoff = record?.handoff;
  if (!handoff || handoff.state !== "MERGE_READY") {
    return { queueState: "NOT_QUEUED", blockers: ["MERGE_READY_HANDOFF_MISSING"] };
  }
  const audit = {
    candidateSha: handoff.candidateSha,
    mainSha: handoff.targetMainSha,
    authoritySha: handoff.authoritySha,
  };
  const blockers = validateMergeReadyLive({ audit, pr, targetMainSha, coreMainSha, checkRuns, requiredCheckNames });
  return {
    queueState: blockers.length ? "RECHECK_REQUIRED" : "READY",
    blockers,
    featureCode: record.featureCode,
    featureId: record.featureId,
    projectCode: record.projectCode,
    repo: record.repo,
    prNumber: record.prNumber,
    queuedAt: handoff.queuedAt,
    candidateSha: handoff.candidateSha,
    auditRisk: handoff.auditRisk,
    auditSource: handoff.auditSource,
    prUrl: pr?.html_url ?? handoff.prUrl ?? null,
    checks: checkRuns.map((item) => ({ name: item.name, status: item.status, conclusion: item.conclusion })),
  };
}

function sha(value) {
  return /^[0-9a-f]{40}$/.test(value ?? "");
}
