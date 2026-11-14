/** PAP-765 · BO Opening Evidence approve/reject; Epic PAP-759 · SCH-OPENING-EVIDENCE.
 * Pure domain tests only, PAP-761 Core source PREP. No D1/Worker/API/ACL claim.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideOpeningEvidenceRound,
  type OpeningReviewRecord,
  type EffectiveOpeningReviewer,
  type OpeningReviewDecision,
} from "../src/modules/delivery/domain/opening-evidence-review-contract";

const historyRound = Object.freeze({
  roundId: "rnd_1",
  submittedByStaffId: "staff_01",
  submittedAt: "2026-11-14T08:00:00.000Z",
  privateAssetIds: Object.freeze(["private_1"]),
  status: "REJECTED" as const,
  reviewedByStaffId: "staff_manager",
  reviewedAt: "2026-11-14T08:01:00.000Z",
  reason: "Chụp lại góc cửa ra vào",
  decisionKey: "review_01",
});
const activeRound = Object.freeze({
  roundId: "rnd_2",
  submittedByStaffId: "staff_01",
  submittedAt: "2026-11-14T08:02:00.000Z",
  privateAssetIds: Object.freeze(["private_2", "private_3"]),
  status: "PENDING" as const,
});
const record: OpeningReviewRecord = Object.freeze({
  openingEvidenceId: "opening_01",
  centerId: "ctr_cantho",
  openingState: "OPENED",
  version: 7,
  rounds: Object.freeze([historyRound, activeRound]),
});
const reviewer: EffectiveOpeningReviewer = Object.freeze({
  reviewerStaffId: "staff_manager",
  effectiveCenterId: "ctr_cantho",
  reviewerSource: "CORE_AUTHENTICATED_ACTOR",
  reviewCapabilityVerified: true,
});
const approve: OpeningReviewDecision = Object.freeze({
  roundId: "rnd_2",
  expectedVersion: 7,
  decisionKey: "review_02",
  outcome: "APPROVED",
  decidedAt: "2026-11-14T08:03:00.000Z",
});
const rejected: OpeningReviewDecision = {
  ...approve,
  outcome: "REJECTED",
  reason: "Bổ sung ảnh khu vực cửa chính",
};
const run = (
  source: OpeningReviewRecord = record,
  actor: EffectiveOpeningReviewer = reviewer,
  decision: OpeningReviewDecision = approve,
) => decideOpeningEvidenceRound(source, actor, decision);
const fails = (fn: () => unknown, code: string) => assert.throws(fn,
  (error: unknown) => error instanceof Error && error.message === code);
// PAP-765: noUncheckedIndexedAccess under protected Core typecheck.
const requiredRound = (value: OpeningReviewRecord, index: number) => {
  const round = value.rounds[index];
  assert.ok(round, `Missing review round at index ${index}`);
  return round;
};

void test("PAP-765 approve only latest PENDING round, keep prior rejected photo and OPEN intact", () => {
  const next = run();
  assert.equal(next.openingState, "OPENED");
  assert.equal(next.version, 8);
  assert.equal(next.rounds.length, 2);
  assert.strictEqual(next.rounds[0], historyRound);
  assert.deepEqual(requiredRound(next, 1).privateAssetIds, ["private_2", "private_3"]);
  assert.equal(requiredRound(next, 1).status, "APPROVED");
  assert.equal(requiredRound(next, 1).reviewedByStaffId, "staff_manager");
  assert.equal(requiredRound(record, 1).status, "PENDING");
  assert.ok(Object.isFrozen(next));
  assert.ok(Object.isFrozen(next.rounds));
});

void test("PAP-765 reject only with actionable reason; retain immutable history", () => {
  const next = run(record, reviewer, rejected);
  assert.equal(requiredRound(next, 1).status, "REJECTED");
  assert.equal(requiredRound(next, 1).reason, "Bổ sung ảnh khu vực cửa chính");
  assert.strictEqual(next.rounds[0], historyRound);
  assert.equal(next.openingState, "OPENED");
  fails(() => run(record, reviewer, {...rejected, reason: "ngắn"}), "ACTIONABLE_REJECTION_REASON_REQUIRED");
  fails(() => run(record, reviewer, {...rejected, reason: "        "}), "ACTIONABLE_REJECTION_REASON_REQUIRED");
});

void test("PAP-765 exact idempotent replay is safe, conflicting duplicate cannot override verdict", () => {
  const approved = run();
  assert.strictEqual(run(approved, reviewer, approve), approved);
  fails(() => run(approved, reviewer, {...approve, decisionKey: "review_different"}), "ROUND_ALREADY_REVIEWED");
  fails(() => run(approved, reviewer, rejected), "ROUND_ALREADY_REVIEWED");
});

void test("PAP-765 optimistic CAS and latest-round rule reject stale review", () => {
  fails(() => run(record, reviewer, {...approve, expectedVersion: 6}), "REVIEW_VERSION_CONFLICT");
  fails(() => run(record, reviewer, {...approve, expectedVersion: 8}), "REVIEW_VERSION_CONFLICT");
  fails(() => run(record, reviewer, {...approve, roundId: "rnd_1"}), "ONLY_LATEST_ROUND_REVIEWABLE");
});

void test("PAP-765 reviewer must be effective authorized Core actor in matching Center", () => {
  fails(() => run(record, {...reviewer, effectiveCenterId: "ctr_other"}), "REVIEWER_CROSS_CENTER_DENIED");
  fails(() => run(record, {...reviewer, reviewCapabilityVerified: false} as unknown as EffectiveOpeningReviewer),
    "REVIEWER_EFFECTIVE_PERMISSION_REQUIRED");
  fails(() => run(record, {...reviewer, reviewerSource: "TOS_LOCAL_LABEL"} as unknown as EffectiveOpeningReviewer),
    "REVIEWER_EFFECTIVE_PERMISSION_REQUIRED");
  fails(() => run(record, {...reviewer, reviewerStaffId: "staff_01"}),
    "SELF_REVIEW_DENIED_PENDING_FOUNDER_POLICY");
});

void test("PAP-765 denies malformed photo proof and uncommitted opening", () => {
  fails(() => run({...record, rounds: [...record.rounds.slice(0,-1),
    {...activeRound, privateAssetIds: []}]}), "VALID_PRIVATE_SUBMISSION_REQUIRED");
  fails(() => run({...record, openingState: "PROJECTED"} as unknown as OpeningReviewRecord),
    "VALID_OPENING_RECORD_REQUIRED");
  fails(() => run({...record, version: 0}), "VALID_OPENING_RECORD_REQUIRED");
});

void test("PAP-765 reviewer cannot decide before submission or forge decision identity", () => {
  fails(() => run(record, reviewer, {...approve, decidedAt: "2026-11-14T07:59:00.000Z"}),
    "REVIEW_PREDATES_SUBMISSION");
  fails(() => run(record, reviewer, {...approve, decisionKey: ""}), "INVALID_REVIEW_DECISION");
  fails(() => run(record, reviewer, {...approve, outcome: "REOPEN_CLASS"} as unknown as OpeningReviewDecision),
    "INVALID_REVIEW_DECISION");
});

void test("PAP-765 review state contains no class closure or timekeeping side effect", () => {
  const after = run(record, reviewer, rejected);
  assert.equal(after.openingState, "OPENED");
  assert.ok(!("timekeepingStatus" in after));
  assert.ok(!("diaryStatus" in after));
  assert.ok(!("classClosedAt" in after));
  assert.equal(requiredRound(after, 0).reviewedByStaffId, historyRound.reviewedByStaffId);
});
