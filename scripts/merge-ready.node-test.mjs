import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import {
  buildMergeReadyHandoff,
  evaluateQueuedHandoff,
  validateMergeReadyAudit,
  validateMergeReadyLive,
} from "./lib/merge-ready.mjs";

const sha = (char) => char.repeat(40);
const baseAudit = {
  verdict: "PASS",
  auditState: "COMPLETED",
  mergeAuthoritative: true,
  featureCode: "PLT-ENTRY",
  featureId: "delivery-entry-governance",
  repoName: "pino-core",
  candidateSha: sha("a"),
  mainSha: sha("b"),
  authoritySha: sha("b"),
  risk: "CRITICAL",
  passResults: [
    { passKind: "CONTRACT", reviewer: "CODEX", verdict: "PASS", p0: 0, p1: 0 },
    { passKind: "ADVERSARIAL", reviewer: "CODEX", verdict: "PASS", p0: 0, p1: 0 },
    { passKind: "UNGUIDED", reviewer: "CODEX", verdict: "PASS", p0: 0, p1: 0 },
  ],  drift: { staleReasons: [] },
  candidateProof: {
    workingTreeEqualsTarget: true,
    syntheticPatchStable: true,
    syntheticStatusStable: true,
    sourcePatchId: "patch-id",
  },
  tamperProof: {
    authorityUntampered: true,
    targetCleanAfter: true,
    targetHeadAfter: sha("a"),
  },
  manualAudit: null,
};

const pr = {
  state: "open",
  draft: false,
  mergeable: true,
  head: { sha: sha("a") },
  base: { ref: "main" },
  html_url: "https://github.com/vmtct/pino-core/pull/450",
};
const checks = [{ name: "validate", status: "completed", conclusion: "success" }];
const requiredChecks = ["validate"];

test("clean authoritative audit can become MERGE_READY", () => {
  assert.deepEqual(validateMergeReadyAudit(baseAudit, {
    featureCode: "PLT-ENTRY", featureId: "delivery-entry-governance", repo: "vmtct/pino-core",
  }), []);
  assert.deepEqual(validateMergeReadyLive({ audit: baseAudit, pr, targetMainSha: sha("b"), coreMainSha: sha("b"), checkRuns: checks, requiredCheckNames: requiredChecks }), []);
});test("MERGE_READY fails closed on moved head/main, conflict, or non-green CI", () => {
  const blockers = validateMergeReadyLive({
    audit: baseAudit,
    pr: { ...pr, mergeable: false, head: { sha: sha("c") } },
    targetMainSha: sha("d"),
    coreMainSha: sha("e"),
    checkRuns: [{ name: "validate", status: "completed", conclusion: "failure" }],
    requiredCheckNames: requiredChecks,
  });
  for (const expected of [
    "PR_NOT_MERGEABLE", "PR_HEAD_MOVED", "TARGET_MAIN_MOVED_AFTER_AUDIT",
    "CORE_AUTHORITY_MOVED_AFTER_AUDIT", "EXACT_HEAD_CI_NOT_GREEN",
  ]) assert.ok(blockers.includes(expected), expected);
});

test("MERGE_READY rejects unrelated green checks when required CI is absent", () => {
  const blockers = validateMergeReadyLive({
    audit: baseAudit, pr, targetMainSha: sha("b"), coreMainSha: sha("b"),
    checkRuns: [{ name: "unrelated", status: "completed", conclusion: "success" }], requiredCheckNames: requiredChecks,
  });
  assert.ok(blockers.includes("REQUIRED_CI_CHECK_MISSING:validate"));
});

test("manual independent PASS can be represented without a pending handoff", () => {
  const manual = {
    ...baseAudit,
    risk: "STANDARD",
    passResults: [{ passKind: "CONTRACT", reviewer: "MANUAL_EXTERNAL", verdict: "PASS", p0: 0, p1: 0 }],
  };
  assert.deepEqual(validateMergeReadyAudit(manual, {
    featureCode: "PLT-ENTRY", featureId: "delivery-entry-governance", repo: "vmtct/pino-core",
  }), []);
  assert.ok(validateMergeReadyAudit({ ...manual, manualAudit: { required: true } }, {
    featureCode: "PLT-ENTRY", featureId: "delivery-entry-governance", repo: "vmtct/pino-core",
  }).includes("MANUAL_AUDIT_PENDING"));
});test("handoff preserves audit provenance and Control Tower revalidates it", () => {
  const handoff = buildMergeReadyHandoff({ audit: baseAudit, checkRuns: checks, prUrl: pr.html_url, now: new Date("2026-09-01T02:00:00Z") });
  assert.equal(handoff.state, "MERGE_READY");
  assert.equal(handoff.target, "CONTROL_TOWER_MERGE_QUEUE");
  assert.equal(handoff.auditSource, "CODEX");
  const record = {
    featureCode: "PLT-ENTRY",
    featureId: "delivery-entry-governance",
    projectCode: "PRJ-PLT",
    repo: "vmtct/pino-core",
    prNumber: 450,
    handoff,
  };
  const ready = evaluateQueuedHandoff({ record, pr, targetMainSha: sha("b"), coreMainSha: sha("b"), checkRuns: checks, requiredCheckNames: requiredChecks });
  assert.equal(ready.queueState, "READY");
  assert.deepEqual(ready.blockers, []);
  const stale = evaluateQueuedHandoff({ record, pr, targetMainSha: sha("c"), coreMainSha: sha("b"), checkRuns: checks, requiredCheckNames: requiredChecks });
  assert.equal(stale.queueState, "RECHECK_REQUIRED");
  assert.ok(stale.blockers.includes("TARGET_MAIN_MOVED_AFTER_AUDIT"));
});

test("delivery:merge-ready persists a handoff consumed by the Control Tower queue", () => {
  const dir = mkdtempSync(join(tmpdir(), "pino-merge-ready-"));
  const store = join(dir, "care.json");
  const auditPath = join(dir, "audit.json");
  const now = new Date().toISOString();
  writeFileSync(store, JSON.stringify({ schemaVersion: 1, records: { "PLT-ENTRY": { schemaVersion: 1, featureCode: "PLT-ENTRY", featureId: "delivery-entry-governance", domain: "PLATFORM", state: "ACTIVE", projectCode: "PRJ-PLT", projectName: "Platform", repo: "vmtct/pino-core", branch: "chore/test", prNumber: 450, leaseHours: 12, claimedAt: now, lastHeartbeatAt: now } } }, null, 2));
  writeFileSync(auditPath, JSON.stringify(baseAudit, null, 2));
  const root = new URL("../", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const ready = spawnSync(process.execPath, [join(root, "scripts/merge-ready.mjs"), "--feature", "PLT-ENTRY", "--project", "PRJ-PLT", "--audit-report", auditPath, "--store", store, "--json"], { encoding: "utf8" });
  assert.equal(ready.status, 0, ready.stderr);
  assert.equal(JSON.parse(ready.stdout).state, "MERGE_READY");
  assert.equal(JSON.parse(readFileSync(store, "utf8")).records["PLT-ENTRY"].handoff.state, "MERGE_READY");
  const queue = spawnSync(process.execPath, [join(root, "scripts/merge-queue.mjs"), "--store", store, "--json"], { encoding: "utf8" });
  assert.equal(queue.status, 0, queue.stderr);
  const report = JSON.parse(queue.stdout);
  assert.equal(report.authority, "CONTROL_TOWER_QUEUE_ONLY");
  assert.equal(report.rows[0].queueState, "STORED_TEST_ONLY");
});
