import assert from "node:assert/strict";
import test from "node:test";
import {
  validateStagingInitialCenterAuthorization,
} from "./staging-initial-center-bootstrap-authorization.mjs";

const sha = "a".repeat(40);

function evidence(overrides = {}) {
  const base = {
    repository: "vmtct/pino-core",
    eventAction: "opened",
    eventActor: "vmtct",
    issue: {
      user: { login: "vmtct" },
      title: "[GPT] Staging initial Center bootstrap",
      state: "open",
      body: `CORE_SHA: ${sha}\nCONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER`,
    },
    mainSha: sha,
    mergedPullRequests: [{ merged_at: "2026-09-07T00:00:00Z", base: { ref: "main" }, merge_commit_sha: sha }],
    ci: { workflow_runs: [{ head_sha: sha, head_branch: "main", event: "push", status: "completed", conclusion: "success" }] },
  };
  return { ...base, ...overrides };
}

function expectReject(value, code) {
  assert.throws(() => validateStagingInitialCenterAuthorization(value), (error) => error?.code === code);
}

test("accepts only the exact newly-opened Founder authorization bound to current merged main and CI", () => {
  assert.deepEqual(validateStagingInitialCenterAuthorization(evidence()), { status: "AUTHORIZED", coreSha: sha });
});

test("rejects wrong repository before mutation authority exists", () => {
  expectReject(evidence({ repository: "vmtct/not-core" }), "REPOSITORY_UNAUTHORIZED");
});

test("rejects wrong initiating actor and non-opened reuse", () => {
  expectReject(evidence({ eventActor: "someone-else" }), "ACTOR_UNAUTHORIZED");
  expectReject(evidence({ eventAction: "edited" }), "EVENT_NOT_NEWLY_OPENED");
});

test("rejects wrong Founder issue creator or title", () => {
  expectReject(evidence({ issue: { ...evidence().issue, user: { login: "someone-else" } } }), "ISSUE_CREATOR_UNAUTHORIZED");
  expectReject(evidence({ issue: { ...evidence().issue, title: "[GPT] Other operation" } }), "TITLE_UNAUTHORIZED");
});

test("rejects wrong token", () => {
  expectReject(evidence({ issue: { ...evidence().issue, body: `CORE_SHA: ${sha}\nCONFIRM: RELEASE_PRODUCTION` } }), "CONFIRM_TOKEN_INVALID");
});

test("rejects duplicate CORE_SHA declarations", () => {
  expectReject(evidence({ issue: { ...evidence().issue, body: `CORE_SHA: ${sha}\nCORE_SHA: ${sha}\nCONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER` } }), "CORE_SHA_CARDINALITY");
});

test("rejects stale CORE_SHA", () => {
  expectReject(evidence({ issue: { ...evidence().issue, body: `CORE_SHA: ${"b".repeat(40)}\nCONFIRM: BOOTSTRAP_STAGING_INITIAL_CENTER` } }), "CORE_SHA_STALE");
});

test("rejects missing merged-PR provenance or exact-main push CI", () => {
  expectReject(evidence({ mergedPullRequests: [] }), "MERGED_PR_PROVENANCE_MISSING");
  expectReject(evidence({ ci: { workflow_runs: [] } }), "EXACT_MAIN_CI_MISSING");
});
