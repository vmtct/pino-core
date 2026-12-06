// PAP-1017 · Production Preflight. Synthetic requests and local source only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildStaffBoRequest, issueTitle, requireProtectedStaffBoContext, verifyStaffBoIssue } from "./greenfield-protected-staff-bo.mjs";

const sha = "a".repeat(40);
const user = { id: 56582243 };
const request = buildStaffBoRequest(sha);
const issue = { number: 123, state: "open", user, title: issueTitle, body: request.body };
const args = {
  event: { action: "opened", repository: { id: 1332939115 }, sender: user, issue },
  issue, coreSha: sha, checkoutSha: sha, currentMain: sha, clean: true,
};

test("the exact Founder issue binds the current Core and the verified Founder login receipt", () => {
  assert.deepEqual(verifyStaffBoIssue(args), request);
  assert.match(request.body, /FOUNDER_LOGIN_ARTIFACT_ID: 15989286585\n/);
  assert.equal(request.plan.fixturePolicy, "RETAIN_INACTIVE_SYNTHETIC_FIXTURES_AND_AUDIT");
  assert.equal(request.plan.predecessor.deployment, "5bca3792-6c27-469c-b150-ee5473b30f33");
  assert.notEqual(buildStaffBoRequest("b".repeat(40)).planSha256, request.planSha256);
});

test("authority fails closed on issue or current-main drift", () => {
  for (const bad of [
    { ...args, currentMain: "b".repeat(40) },
    { ...args, clean: false },
    { ...args, event: { ...args.event, sender: { id: 10 } } },
    { ...args, issue: { ...issue, state: "closed" } },
    { ...args, issue: { ...issue, body: request.body + "\n" } },
    { ...args, issue: { ...issue, pull_request: {} } },
  ]) assert.throws(() => verifyStaffBoIssue(bad), /^Error: STAFF_BO_(MAIN_DRIFT|REQUEST_HOLD)$/);
});

test("the hosted execution guard rejects local invocation", () => {
  assert.throws(() => requireProtectedStaffBoContext({ GITHUB_ACTIONS: "false" }),
    /^Error: STAFF_BO_PROTECTED_CONTEXT_REQUIRED$/);
});

test("the workflow is issue- and environment-gated and credentials are scoped to the exact execution step", () => {
  const workflow = readFileSync(".github/workflows/core-greenfield-candidate-staff-bo.yml", "utf8");
  assert.match(workflow, /^on:\n  issues:\n    types: \[opened\]$/m);
  assert.match(workflow, /^    concurrency:\n      group: pino-core-greenfield-admission-review\n      cancel-in-progress: false$/m);
  assert.match(workflow, /github\.event\.issue\.title == '\[GPT\] Core greenfield candidate Staff BO rehearsal'/);
  assert.match(workflow, /github\.actor_id == '56582243'.*github\.event\.sender\.id == 56582243/);
  assert.match(workflow, /github\.run_attempt == 1\n    environment: production-train-pap1017/);
  const index = workflow.indexOf("name: Execute exact isolated candidate Staff BO rehearsal");
  assert.ok(index > 0);
  assert.doesNotMatch(workflow.slice(0, index), /secrets\.|:\s*write\b/);
  assert.match(workflow.slice(index), /secrets\.CF_PROD_TRAIN_TOKEN/);
  assert.doesNotMatch(workflow, /\bwrangler deploy\b|\bd1 .*restore\b/);
});
