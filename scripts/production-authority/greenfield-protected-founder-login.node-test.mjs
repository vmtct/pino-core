// PAP-1017 · Production Preflight. Synthetic requests and local source only.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildFounderLoginRequest, issueTitle, verifyFounderLoginIssue } from "./greenfield-protected-founder-login.mjs";

const sha = "a".repeat(40);
const user = { id: 56582243 };
const request = buildFounderLoginRequest(sha);
const issue = { number: 123, state: "open", user, title: issueTitle, body: request.body };
const args = {
  event: { action: "opened", repository: { id: 1332939115 }, sender: user, issue },
  issue, coreSha: sha, checkoutSha: sha, currentMain: sha, clean: true,
};

test("the exact Founder issue binds the current Core and the previously approved Center receipt", () => {
  assert.deepEqual(verifyFounderLoginIssue(args), request);
  assert.match(request.body, /CENTER_BOOTSTRAP_ARTIFACT_ID: 15983941571\n/);
  assert.equal(request.plan.predecessor.deployment, "5bca3792-6c27-469c-b150-ee5473b30f33");
  assert.notEqual(buildFounderLoginRequest("b".repeat(40)).planSha256, request.planSha256);
});

test("authority fails closed on issue or current-main drift", () => {
  for (const bad of [
    { ...args, currentMain: "b".repeat(40) },
    { ...args, clean: false },
    { ...args, event: { ...args.event, sender: { id: 10 } } },
    { ...args, issue: { ...issue, state: "closed" } },
    { ...args, issue: { ...issue, body: request.body + "\n" } },
    { ...args, issue: { ...issue, pull_request: {} } },
  ]) assert.throws(() => verifyFounderLoginIssue(bad), /^Error: FOUNDER_(MAIN_DRIFT|REQUEST_HOLD)$/);
});

test("the CLI cannot access credentials or acquire a candidate session on local invocation", () => {
  const child = spawnSync(process.execPath,
    ["scripts/production-authority/greenfield-protected-founder-login.mjs"],
    { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "false" } });
  assert.equal(child.status, 1);
  assert.deepEqual(JSON.parse(child.stdout), {
    status: "HOLD", reason: "FOUNDER_PROTECTED_CONTEXT_REQUIRED", releaseAuthorized: false,
    reopenAuthorized: false, rollbackAuthorized: false,
  });
});

test("the workflow is issue- and environment-gated and credentials are scoped to the exact execution step", () => {
  const workflow = readFileSync(".github/workflows/core-greenfield-candidate-founder-login.yml", "utf8");
  assert.match(workflow, /^on:\n  issues:\n    types: \[opened\]$/m);
  assert.match(workflow, /group: pino-core-greenfield-admission-review\n  cancel-in-progress: false/);
  assert.match(workflow, /github\.event\.issue\.title == '\[GPT\] Core greenfield candidate Founder login'/);
  assert.match(workflow, /github\.actor_id == '56582243'.*github\.event\.sender\.id == 56582243/);
  assert.match(workflow, /github\.run_attempt == 1\n    environment: production-train-pap1017/);
  const index = workflow.indexOf("name: Execute exact isolated candidate Founder login");
  assert.ok(index > 0);
  assert.doesNotMatch(workflow.slice(0, index), /secrets\.|:\s*write\b/);
  assert.match(workflow.slice(index), /secrets\.CF_PROD_TRAIN_TOKEN/);
  assert.doesNotMatch(workflow, /\bwrangler deploy\b|\bd1 .*restore\b/);
});
