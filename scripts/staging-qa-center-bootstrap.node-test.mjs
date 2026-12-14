import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { validateStagingInitialCenterAuthorization, validateStagingQaCenterAuthorization } from "./staging-initial-center-bootstrap-authorization.mjs";
import { validateStagingInitialCenterBootstrapOutput } from "./staging-initial-center-bootstrap-result.mjs";

const sha = "a".repeat(40);
const oldId = "01900000-0000-7000-8000-000000000001";
const newId = "01900000-0000-7000-8000-000000000002";
const title = "[GPT] Staging QA Center bootstrap";
const body = ["CORE_SHA: " + sha, "CONFIRM: BOOTSTRAP_STAGING_QA_CENTER", "EXPECTED_CURRENT_CENTER_ID: " + oldId].join("\n");
const evidence = () => ({
  repository: "vmtct/pino-core", eventActor: "vmtct", eventAction: "opened", eventTitle: title,
  issue: { user: { login: "vmtct" }, title, state: "open", body },
  mainSha: sha, mergedPullRequests: [{ merged_at: "2026-12-14", base: { ref: "main" }, merge_commit_sha: sha }],
  ci: { workflow_runs: [{ head_sha: sha, head_branch: "main", event: "push", status: "completed", conclusion: "success" }] },
});
test("QA authority requires distinct exact title, confirmation, baseline and inherited main provenance", () => {
  assert.deepEqual(validateStagingQaCenterAuthorization(evidence()), { status: "AUTHORIZED", coreSha: sha, operation: "QA", expectedCurrentCenterId: oldId });
  assert.throws(() => validateStagingInitialCenterAuthorization(evidence()), { code: "TITLE_UNAUTHORIZED" });
  for (const [key, value, code] of [
    ["eventTitle", "[GPT] Staging initial Center bootstrap", "EVENT_TITLE_UNAUTHORIZED"],
    ["mainSha", "b".repeat(40), "CORE_SHA_STALE"],
    ["eventActor", "not-founder", "ACTOR_UNAUTHORIZED"],
  ]) assert.throws(() => validateStagingQaCenterAuthorization({ ...evidence(), [key]: value }), { code });
  for (const [newBody, code] of [
    [body.replace("BOOTSTRAP_STAGING_QA_CENTER", "BOOTSTRAP_STAGING_INITIAL_CENTER"), "CONFIRM_TOKEN_INVALID"],
    [body + "\nEXPECTED_CURRENT_CENTER_ID: " + oldId, "EXPECTED_CURRENT_CENTER_ID_INVALID"],
    [body.replace(oldId, "invalid"), "EXPECTED_CURRENT_CENTER_ID_INVALID"],
  ]) {
    const e = evidence(); e.issue.body = newBody;
    assert.throws(() => validateStagingQaCenterAuthorization(e), { code });
  }
});
test("QA result rejects different Center, baseline drift or initial operation replay", () => {
  const expected = { coreSha: sha, founderIssueNumber: 2760, operation: "QA", expectedCurrentCenterId: oldId };
  const result = { status: "PASS", transition: "CREATED", centerId: newId, centerKey: "qa", displayName: "QA", timeZone: "Asia/Ho_Chi_Minh", centerStatus: "active", expectedCurrentCenterId: oldId, coreSha: sha, founderIssueNumber: 2760, idempotencyKeyHash: "f".repeat(64) };
  const verify = (changes, options = expected) => validateStagingInitialCenterBootstrapOutput(JSON.stringify({ ...result, ...changes }), options);
  assert.deepEqual(verify({}), result);
  assert.throws(() => verify({ centerId: oldId }), { code: "RESULT_BASELINE_MISMATCH" });
  assert.throws(() => verify({ expectedCurrentCenterId: newId }), { code: "RESULT_BASELINE_MISMATCH" });
  assert.throws(() => verify({ displayName: "CONFLICT" }), { code: "RESULT_CENTER_MEANING_INVALID" });
  assert.throws(() => verify({}, { ...expected, operation: "INITIAL" }), { code: "RESULT_CENTER_MEANING_INVALID" });
  assert.throws(() => verify({ idempotencyKeyHash: null }), { code: "RESULT_RECEIPT_INVALID" });
});
test("legacy workflow rechecks operation and baseline after exact SHA checkout; no new credential or binding", () => {
  const workflow = fs.readFileSync(".github/workflows/staging-initial-center-bootstrap.yml", "utf8");
  assert.match(workflow, /Authorized operation changed/);
  assert.match(workflow, /Authorized baseline Center identity changed/);
  assert.equal([...workflow.matchAll(/--arg eventTitle "\$EVENT_TITLE"/g)].length, 2);
  assert.match(workflow, /--operation "\$BOOTSTRAP_OPERATION" --expected-current-center-id "\$EXPECTED_CURRENT_CENTER_ID"/);
  assert.match(workflow, /group: staging-initial-center-bootstrap/);
  assert.doesNotMatch(workflow, /secret put|--env production|wrangler deploy/);
});

test("superseded THN authorization cannot enter QA bootstrap", () => {
  const e = evidence();
  e.eventTitle = "[GPT] Staging THN Center bootstrap";
  e.issue.title = e.eventTitle;
  e.issue.body = e.issue.body.replace("BOOTSTRAP_STAGING_QA_CENTER", "BOOTSTRAP_STAGING_THN_CENTER");
  assert.throws(() => validateStagingQaCenterAuthorization(e), { code: "TITLE_UNAUTHORIZED" });
});
