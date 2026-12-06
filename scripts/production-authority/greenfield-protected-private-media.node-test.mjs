// PAP-1017 · Production Preflight. Synthetic requests and local source only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildPrivateMediaRequest, issueTitle, requireProtectedPrivateMediaContext, verifyPrivateMediaIssue, verifyHoTosRehearsalEvidence, verifyPrivateMediaPerimeter } from "./greenfield-protected-private-media.mjs";

const sha = "a".repeat(40);
const user = { id: 56582243 };
const request = buildPrivateMediaRequest(sha);
const issue = { number: 123, state: "open", user, title: issueTitle, body: request.body };
const args = {
  event: { action: "opened", repository: { id: 1332939115 }, sender: user, issue },
  issue, coreSha: sha, checkoutSha: sha, currentMain: sha, clean: true,
};

test("the exact Founder issue binds the current Core and the verified Core HO/TOS rehearsal receipt", () => {
  assert.deepEqual(verifyPrivateMediaIssue(args), request);
  assert.match(request.body, /HO_TOS_REHEARSAL_ARTIFACT_ID: 15999041962\n/);
  assert.equal(request.plan.fixturePolicy, "REMOVE_ONLY_OWNED_SYNTHETIC_OBJECTS");
  assert.equal(request.plan.predecessor.deployment, "5bca3792-6c27-469c-b150-ee5473b30f33");
  assert.notEqual(buildPrivateMediaRequest("b".repeat(40)).planSha256, request.planSha256);
});

test("authority fails closed on issue or current-main drift", () => {
  for (const bad of [
    { ...args, currentMain: "b".repeat(40) },
    { ...args, clean: false },
    { ...args, event: { ...args.event, sender: { id: 10 } } },
    { ...args, issue: { ...issue, state: "closed" } },
    { ...args, issue: { ...issue, body: request.body + "\n" } },
    { ...args, issue: { ...issue, pull_request: {} } },
  ]) assert.throws(() => verifyPrivateMediaIssue(bad), /^Error: PRIVATE_MEDIA_(MAIN_DRIFT|REQUEST_HOLD)$/);
});

test("prior Core HO/TOS execution requires the exact first attempt and archive bytes", () => {
  const proof = request.plan.hoTosReceipt;
  const run = {
    id: proof.runId, workflow_id: 443161380,
    path: ".github/workflows/core-greenfield-candidate-ho-tos.yml",
    repository: { id: 1332939115 }, head_repository: { id: 1332939115 },
    head_branch: "main", head_sha: proof.sourceSha, event: "issues", actor: user,
    run_attempt: 1, status: "completed", conclusion: "success",
  };
  const archive = Buffer.from("synthetic archive");
  const artifact = {
    id: proof.artifactId, name: "greenfield-candidate-ho-tos-" + proof.runId + "-1",
    expired: false, size_in_bytes: archive.length, digest: "sha256:" + proof.digest,
    workflow_run: {
      id: proof.runId, repository_id: 1332939115, head_repository_id: 1332939115,
      head_sha: proof.sourceSha, head_branch: "main",
    },
  };
  assert.throws(() => verifyHoTosRehearsalEvidence({ ...run, run_attempt: 2 }, artifact, archive),
    /^Error: PRIVATE_MEDIA_HO_TOS_RUN_DRIFT$/);
  assert.throws(() => verifyHoTosRehearsalEvidence(run, artifact, archive),
    /^Error: PRIVATE_MEDIA_HO_TOS_ARCHIVE_DRIFT$/);
});

test("the hosted execution guard rejects local invocation", () => {
  assert.throws(() => requireProtectedPrivateMediaContext({ GITHUB_ACTIONS: "false" }),
    /^Error: PRIVATE_MEDIA_PROTECTED_CONTEXT_REQUIRED$/);
});

test("the workflow is issue- and environment-gated and credentials are scoped to the exact execution step", () => {
  const workflow = readFileSync(".github/workflows/core-greenfield-candidate-private-media.yml", "utf8");
  assert.match(workflow, /^on:\n  issues:\n    types: \[opened\]$/m);
  assert.match(workflow, /^    concurrency:\n      group: pino-core-greenfield-admission-review\n      cancel-in-progress: false$/m);
  assert.match(workflow, /github\.event\.issue\.title == '\[GPT\] Core greenfield candidate private media rehearsal'/);
  assert.match(workflow, /github\.actor_id == '56582243'.*github\.event\.sender\.id == 56582243/);
  assert.match(workflow, /github\.run_attempt == 1\n    environment: production-train-pap1017/);
  const index = workflow.indexOf("name: Execute exact isolated candidate private media rehearsal");
  assert.ok(index > 0);
  assert.doesNotMatch(workflow.slice(0, index), /secrets\.|:\s*write\b/);
  assert.match(workflow.slice(index), /secrets\.CF_PROD_TRAIN_TOKEN/);
  assert.doesNotMatch(workflow, /\bwrangler deploy\b|\bd1 .*restore\b/);
});

test("requires private candidate bucket domains before runtime access", async () => {
  const read = [];
  const observer = async request => {
    read.push(request);
    return { success: true, result: request.path.endsWith("/managed") ? { enabled: false } : { domains: [] } };
  };
  await verifyPrivateMediaPerimeter(observer);
  assert.deepEqual(read.map(x => x.path.split("/").slice(-3).join("/")), [
    "pino-member-media-cutover-pap1017/domains/custom", "pino-member-media-cutover-pap1017/domains/managed",
    "pino-staff-documents-cutover-pap1017/domains/custom", "pino-staff-documents-cutover-pap1017/domains/managed",
  ]);
  assert.ok(read.every(x => x.method === "GET"));
  await assert.rejects(() => verifyPrivateMediaPerimeter(async request => ({
    success: true, result: request.path.endsWith("/managed") ? { enabled: true } : { domains: [] },
  })), /^Error: PRIVATE_MEDIA_PUBLIC_ROUTE_UNPROVEN$/);
});
