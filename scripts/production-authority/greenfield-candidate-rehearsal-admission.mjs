// PAP-1017 · Production Preflight. Exact authorization for the protected rehearsal.
import { createHash } from "node:crypto";
import { buildStaffBoRequest } from "./greenfield-protected-staff-bo.mjs";

export const issueTitle = "[GPT] Core greenfield protected candidate rehearsal";
export const workflowPath = ".github/workflows/core-greenfield-protected-candidate-rehearsal.yml";
export const repo = "vmtct/pino-core";
export const repoId = 1332939115;
export const founderId = 56582243;
const sha = /^[a-f0-9]{40}$/;
const positive = value => Number.isSafeInteger(value) && value > 0;
const byFounder = actor => actor?.id === founderId && actor.login === "vmtct";
const scopedRepo = value => value?.id === repoId && value.full_name === repo;

function requireEvidence(value, reason) {
  if (!value) throw Error(reason);
}

export function buildCandidateRehearsalRequest(coreSha) {
  requireEvidence(typeof coreSha === "string" && sha.test(coreSha), "CANDIDATE_REHEARSAL_SOURCE_INVALID");
  const { plan: predecessor } = buildStaffBoRequest(coreSha);
  const plan = {
    kind: "PINO_GREENFIELD_PROTECTED_CANDIDATE_REHEARSAL_V1",
    coreSha,
    teamSha: "db65bbf1a5fff635acead1a90d2cb7106f7e2e04",
    evaluatorSha: "55709b2dd68b0eb88d2a17c230e8e366f2cc27ec",
    target: predecessor.target,
    predecessor: predecessor.predecessor,
    founderReceipt: predecessor.founderReceipt,
    snapshot: {
      sourceSha: "03a4c218994bfaebf3091eab72659b37a396e755",
      runId: 47728661669,
      artifactId: 16020104046,
      archiveSha256: "c05270fc0abe243e58538365413c4e0aa3ebefd8fce79de38caa550d9d754251",
      stagingRunId: 47726012948,
      candidateDbId: predecessor.target.candidateDb,
    },
    fixturePolicy: predecessor.fixturePolicy,
    fixtureGeneration: "retained-v2",
    productionHold: true,
    releaseAuthorized: false,
  };
  const planSha256 = createHash("sha256").update(JSON.stringify(plan)).digest("hex");
  const body = [
    "CONFIRM: REHEARSE_GREENFIELD_PROTECTED_CANDIDATE_ONLY",
    "CORE_SHA: " + plan.coreSha,
    "TEAM_SHA: " + plan.teamSha,
    "EVALUATOR_SHA: " + plan.evaluatorSha,
    "CANDIDATE_DB: " + plan.target.candidateDb,
    "MEMBER_MEDIA: " + plan.target.memberMedia,
    "STAFF_DOCUMENTS: " + plan.target.staffDocuments,
    "CENTER_ID: " + plan.founderReceipt.id,
    "FOUNDER_LOGIN_RUN_ID: " + plan.founderReceipt.runId,
    "POST_BOOTSTRAP_SNAPSHOT_RUN_ID: " + plan.snapshot.runId,
    "FIXTURE_POLICY: " + plan.fixturePolicy,
    "FIXTURE_GENERATION: " + plan.fixtureGeneration,
    "PRODUCTION: HOLD",
    "PLAN_SHA256: " + planSha256,
  ].join("\n");
  return { plan, body, planSha256 };
}

export function verifyCandidateRehearsalIssue({ event, issue, coreSha, checkoutSha, currentMain, clean }) {
  const approved = buildCandidateRehearsalRequest(coreSha);
  requireEvidence(clean === true && checkoutSha === coreSha && currentMain === coreSha,
    "CANDIDATE_REHEARSAL_MAIN_DRIFT");
  requireEvidence(event?.action === "opened" && scopedRepo(event.repository) &&
    byFounder(event.sender) && byFounder(event.issue?.user) && byFounder(issue?.user) &&
    positive(event.issue?.number) && issue?.number === event.issue.number &&
    issue.state === "open" && !issue.pull_request && !event.issue.pull_request &&
    issue.title === issueTitle && event.issue.title === issueTitle &&
    issue.body === approved.body && event.issue.body === approved.body,
  "CANDIDATE_REHEARSAL_ISSUE_HOLD");
  return approved;
}

export function verifyCandidateRehearsalRun({ run, runId, coreSha }) {
  requireEvidence(positive(runId) && run?.id === runId && run.path === workflowPath &&
    scopedRepo(run.repository) && scopedRepo(run.head_repository) &&
    byFounder(run.actor) && byFounder(run.triggering_actor) && run.head_sha === coreSha &&
    run.head_branch === "main" && run.event === "issues" && run.run_attempt === 1 && run.status === "in_progress",
  "CANDIDATE_REHEARSAL_RUN_DRIFT");
}
