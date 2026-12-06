// PAP-1017 · Production Preflight. Synthetic requests and local source only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildHoTosRequest, issueTitle, requireProtectedHoTosContext, verifyHoTosIssue, verifyStaffBoRehearsalEvidence } from "./greenfield-protected-ho-tos.mjs";

const sha = "a".repeat(40);
const user = { id: 56582243 };
const request = buildHoTosRequest(sha);
const issue = { number: 123, state: "open", user, title: issueTitle, body: request.body };
const args = {
  event: { action: "opened", repository: { id: 1332939115 }, sender: user, issue },
  issue, coreSha: sha, checkoutSha: sha, currentMain: sha, clean: true,
};

test("the exact Founder issue binds the current Core and the verified Staff/BO rehearsal receipt", () => {
  assert.deepEqual(verifyHoTosIssue(args), request);
  assert.match(request.body, /STAFF_BO_REHEARSAL_ARTIFACT_ID: 15994736944\n/);
  assert.equal(request.plan.fixturePolicy, "RETAIN_INACTIVE_SYNTHETIC_FIXTURES_AND_AUDIT");
  assert.equal(request.plan.predecessor.deployment, "5bca3792-6c27-469c-b150-ee5473b30f33");
  assert.notEqual(buildHoTosRequest("b".repeat(40)).planSha256, request.planSha256);
});

test("authority fails closed on issue or current-main drift", () => {
  for (const bad of [
    { ...args, currentMain: "b".repeat(40) },
    { ...args, clean: false },
    { ...args, event: { ...args.event, sender: { id: 10 } } },
    { ...args, issue: { ...issue, state: "closed" } },
    { ...args, issue: { ...issue, body: request.body + "\n" } },
    { ...args, issue: { ...issue, pull_request: {} } },
  ]) assert.throws(() => verifyHoTosIssue(bad), /^Error: HO_TOS_(MAIN_DRIFT|REQUEST_HOLD)$/);
});

test("prior Staff/BO execution requires the exact first attempt and archive bytes", () => {
  const proof = request.plan.staffBoReceipt;
  const run = {
    id: proof.runId, workflow_id: 443078320,
    path: ".github/workflows/core-greenfield-candidate-staff-bo.yml",
    repository: { id: 1332939115 }, head_repository: { id: 1332939115 },
    head_branch: "main", head_sha: proof.sourceSha, event: "issues", actor: user,
    run_attempt: 1, status: "completed", conclusion: "success",
  };
  const archive = Buffer.from("synthetic archive");
  const artifact = {
    id: proof.artifactId, name: "greenfield-candidate-staff-bo-" + proof.runId + "-1",
    expired: false, size_in_bytes: archive.length, digest: "sha256:" + proof.digest,
    workflow_run: {
      id: proof.runId, repository_id: 1332939115, head_repository_id: 1332939115,
      head_sha: proof.sourceSha, head_branch: "main",
    },
  };
  assert.throws(() => verifyStaffBoRehearsalEvidence({ ...run, run_attempt: 2 }, artifact, archive),
    /^Error: HO_TOS_STAFF_BO_RUN_DRIFT$/);
  assert.throws(() => verifyStaffBoRehearsalEvidence(run, artifact, archive),
    /^Error: HO_TOS_STAFF_BO_ARCHIVE_DRIFT$/);
});

test("the hosted execution guard rejects local invocation", () => {
  assert.throws(() => requireProtectedHoTosContext({ GITHUB_ACTIONS: "false" }),
    /^Error: HO_TOS_PROTECTED_CONTEXT_REQUIRED$/);
});

test("the workflow is issue- and environment-gated and credentials are scoped to the exact execution step", () => {
  const workflow = readFileSync(".github/workflows/core-greenfield-candidate-ho-tos.yml", "utf8");
  assert.match(workflow, /^on:\n  issues:\n    types: \[opened\]$/m);
  assert.match(workflow, /^    concurrency:\n      group: pino-core-greenfield-admission-review\n      cancel-in-progress: false$/m);
  assert.match(workflow, /github\.event\.issue\.title == '\[GPT\] Core greenfield candidate HO TOS rehearsal'/);
  assert.match(workflow, /github\.actor_id == '56582243'.*github\.event\.sender\.id == 56582243/);
  assert.match(workflow, /github\.run_attempt == 1\n    environment: production-train-pap1017/);
  const index = workflow.indexOf("name: Execute exact isolated candidate HO TOS rehearsal");
  assert.ok(index > 0);
  assert.doesNotMatch(workflow.slice(0, index), /secrets\.|:\s*write\b/);
  assert.match(workflow.slice(index), /secrets\.CF_PROD_TRAIN_TOKEN/);
  assert.doesNotMatch(workflow, /\bwrangler deploy\b|\bd1 .*restore\b/);
});
