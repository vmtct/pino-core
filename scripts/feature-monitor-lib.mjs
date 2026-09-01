const FAILURE_CONCLUSIONS = new Set([
  "action_required",
  "cancelled",
  "failure",
  "startup_failure",
  "timed_out",
]);

const PASS_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

export function normalizeRepo(repo, defaultOwner = "vmtct") {
  if (!repo) return null;
  const normalized = String(repo).trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  if (!normalized) return null;
  return normalized.includes("/") ? normalized : `${defaultOwner}/${normalized}`;
}

export function summarizeCiEvidence(statusPayload = null, checkRunsPayload = null) {
  const statuses = Array.isArray(statusPayload?.statuses) ? statusPayload.statuses : [];
  const checks = Array.isArray(checkRunsPayload?.check_runs) ? checkRunsPayload.check_runs : [];
  const counts = { total: statuses.length + checks.length, passed: 0, pending: 0, failed: 0 };

  for (const item of statuses) {
    const state = String(item?.state ?? "").toLowerCase();
    if (state === "success") counts.passed += 1;
    else if (state === "pending") counts.pending += 1;
    else if (state === "failure" || state === "error") counts.failed += 1;
  }

  for (const item of checks) {
    const status = String(item?.status ?? "").toLowerCase();
    const conclusion = String(item?.conclusion ?? "").toLowerCase();
    if (status !== "completed") counts.pending += 1;
    else if (FAILURE_CONCLUSIONS.has(conclusion)) counts.failed += 1;
    else if (PASS_CONCLUSIONS.has(conclusion)) counts.passed += 1;
    else counts.pending += 1;
  }

  let state = "NONE";
  if (counts.failed > 0) state = "FAIL";
  else if (counts.pending > 0) state = "PENDING";
  else if (counts.total > 0 && counts.passed === counts.total) state = "PASS";
  else if (counts.total > 0) state = "UNKNOWN";

  return { state, ...counts };
}

export function buildHomeProjectMap(projectConfig) {
  return new Map((projectConfig?.projects ?? []).map((project) => [project.homeDomain, project]));
}

export function selectPlanningProject({ feature, careRecord, projectConfig }) {
  const projects = projectConfig?.projects ?? [];
  if (careRecord?.state === "ACTIVE" && careRecord.projectCode) {
    return projects.find((project) => project.projectCode === careRecord.projectCode) ?? null;
  }
  return projects.find((project) => project.homeDomain === feature.domain) ?? null;
}

export function monitorAttentionReasons(row, recordedCare, prEvidence) {
  const reasons = [...(row.blockers ?? [])];
  if (recordedCare?.state === "STALE") reasons.push("STALE_CARE");
  if (prEvidence?.ci?.state === "FAIL") reasons.push("CI_FAILURE");
  if (recordedCare?.state === "ACTIVE" && prEvidence?.state && prEvidence.state !== "open") {
    reasons.push("CARE_PR_NOT_OPEN");
  }
  return [...new Set(reasons)];
}

export function summarizeRows(rows) {
  const summary = {
    total: rows.length,
    active: 0,
    implementing: 0,
    attention: 0,
    openPrs: 0,
    ciFail: 0,
    ciPending: 0,
  };
  for (const row of rows) {
    if (row.activity?.active) summary.active += 1;
    if (row.implementationStatus === "PARTIAL" || row.readinessStatus === "IMPLEMENTING") summary.implementing += 1;
    if ((row.attentionReasons ?? []).length) summary.attention += 1;
    if (row.pr?.state === "open") summary.openPrs += 1;
    if (row.pr?.ci?.state === "FAIL") summary.ciFail += 1;
    if (row.pr?.ci?.state === "PENDING") summary.ciPending += 1;
  }
  return summary;
}

export function summarizeReleaseEvidence({ feature, releasePlan, checkpoint, pr }) {
  const proven = new Set();
  if (pr?.ci?.state === "PASS") proven.add("CI_PASS");
  if (feature?.validationEvidencePath) proven.add("SPEC_CODE_TEST_REVIEW");

  const delivery = checkpoint?.delivery ?? {};
  const stagedByReadiness = ["STAGING_READY", "PROD_READY", "LIVE"].includes(feature?.readinessStatus) && Boolean(feature?.validationEvidencePath);
  if (delivery.staging === "PASS" || delivery.stagingE2E === "PASS" || stagedByReadiness) proven.add("EPHEMERAL_STAGING_SMOKE");
  if (delivery.stagingE2E === "PASS" || stagedByReadiness) proven.add("FULL_STAGING_E2E");
  if (delivery.production === "PASS") proven.add("CONTROLLED_PROMOTION");
  if (delivery.productionE2E === "PASS") proven.add("PRODUCTION_SMOKE");
  for (const evidence of checkpoint?.releaseEvidence ?? []) {
    const token = typeof evidence === "string" ? evidence : evidence?.type;
    if (token) proven.add(token);
  }

  const required = releasePlan?.requiredEvidence ?? [];
  return {
    proven: required.filter((item) => proven.has(item)),
    missing: required.filter((item) => !proven.has(item)),
  };
}

export function buildActivity(row) {
  const activeCare = row.recordedCare?.state === "ACTIVE";
  const livePr = row.pr?.state === "open";
  const partial = row.implementationStatus === "PARTIAL" || row.readinessStatus === "IMPLEMENTING";
  const openGate = Boolean(row.checkpoint?.nextGate && row.checkpoint.nextGate !== "CLOSED");
  return { active: activeCare || livePr || partial || openGate, activeCare, livePr, partial, openGate };
}
