import assert from "node:assert/strict";
import test from "node:test";
import { buildCandidateRehearsalRequest, founderId, issueTitle, repo, repoId, verifyCandidateRehearsalIssue,
  verifyCandidateRehearsalRun, workflowPath } from "./greenfield-candidate-rehearsal-admission.mjs";

const coreSha = "a".repeat(40);
const auth = { id: founderId, login: "vmtct" };
const repository = { id: repoId, full_name: repo };
const approved = buildCandidateRehearsalRequest(coreSha);
const issue = { number: 1, state: "open", user: auth, title: issueTitle, body: approved.body };
const event = { action: "opened", repository, sender: auth, issue };
const admission = { event, issue, coreSha, checkoutSha: coreSha, currentMain: coreSha, clean: true };

test("binds the exact candidate resources, source, receipts and Production HOLD to the Founder issue", () => {
  assert.deepEqual(verifyCandidateRehearsalIssue(admission), approved);
  assert.equal(approved.plan.releaseAuthorized, false);
  assert.match(approved.body, /PRODUCTION: HOLD/);
  assert.equal(approved.plan.fixtureGeneration, "retained-v2");
  assert.match(approved.body, /FIXTURE_GENERATION: retained-v2/);
  assert.notEqual(buildCandidateRehearsalRequest("b".repeat(40)).planSha256, approved.planSha256);
  for (const change of [
    { clean: false },
    { currentMain: "b".repeat(40) },
    { issue: { ...issue, body: issue.body + "\n" } },
    { issue: { ...issue, body: issue.body.replace("FIXTURE_GENERATION: retained-v2", "FIXTURE_GENERATION: v3") } },
    { issue: { ...issue, state: "closed" } },
    { event: { ...event, sender: { ...auth, id: 2 } } },
    { event: { ...event, issue: { ...issue, pull_request: {} } } },
  ]) assert.throws(() => verifyCandidateRehearsalIssue({ ...admission, ...change }), /CANDIDATE_REHEARSAL_/);
});

test("requires the active first-attempt protected workflow for the exact source", () => {
  const run = { id: 12, path: workflowPath, repository, head_repository: repository, actor: auth, triggering_actor: auth,
    head_sha: coreSha, head_branch: "main", event: "issues", run_attempt: 1, status: "in_progress" };
  const input = { run, runId: 12, coreSha };
  assert.doesNotThrow(() => verifyCandidateRehearsalRun(input));
  for (const change of [
    { run_attempt: 2 }, { event: "workflow_dispatch" }, { status: "completed" }, { path: "wrong.yml" },
    { triggering_actor: { id: 2 } }, { head_sha: "b".repeat(40) },
  ]) assert.throws(() => verifyCandidateRehearsalRun({ ...input, run: { ...run, ...change } }), /RUN_DRIFT/);
});
