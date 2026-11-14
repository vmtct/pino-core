/**
 * PAP-765 · BO Opening Evidence approve/reject · Epic PAP-759 · SCH-OPENING-EVIDENCE.
 * PAP-761 · Opening Evidence Core: pure review-round transition (AP_PREP_ONLY).
 *
 * This is NOT a persisted compare-and-swap, an authorization service or an API.
 * Its inputs must be resolved by a trusted Core repository and effective
 * permission evaluator; actual idempotency/CAS belongs in one D1 transaction.
 * Self-approval is denied until a separate Founder-approved policy exists.
 */

export type EvidenceReviewStatus = "PENDING" | "APPROVED" | "REJECTED";

export type OpeningReviewRound = Readonly<{
  roundId: string;
  submittedByStaffId: string;
  submittedAt: string;
  privateAssetIds: readonly string[];
  status: EvidenceReviewStatus;
  reviewedByStaffId?: string;
  reviewedAt?: string;
  reason?: string;
  decisionKey?: string;
}>;

export type OpeningReviewRecord = Readonly<{
  openingEvidenceId: string;
  centerId: string;
  openingState: "OPENED";
  version: number;
  rounds: readonly OpeningReviewRound[];
}>;

export type EffectiveOpeningReviewer = Readonly<{
  reviewerStaffId: string;
  effectiveCenterId: string;
  reviewerSource: "CORE_AUTHENTICATED_ACTOR";
  reviewCapabilityVerified: true;
}>;

export type OpeningReviewDecision = Readonly<{
  roundId: string;
  expectedVersion: number;
  decisionKey: string;
  outcome: "APPROVED" | "REJECTED";
  reason?: string;
  decidedAt: string;
}>;

export class OpeningReviewContractError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "OpeningReviewContractError";
  }
}

function fail(code: string): never {
  throw new OpeningReviewContractError(code);
}

const validId = (id: string): boolean =>
  typeof id === "string" && id.trim() === id && id.length > 0 &&
  !/\s/.test(id) && id.length < 180;

const validInstant = (value: string): boolean =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
  !Number.isNaN(new Date(value).getTime());

const normalizedReason = (reason: string | undefined): string => (reason ?? "").trim();

/**
 * Domain-only deterministic transition. The caller must first authenticate,
 * resolve effective Center capability, load a trusted record, and commit using
 * WHERE version=expectedVersion in D1. This function performs no side effects.
 *
 * Opening OPENED remains independent of PENDING/APPROVED/REJECTED proof review.
 * Earlier review rounds and their photos are never changed.
 */
export function decideOpeningEvidenceRound(
  record: OpeningReviewRecord,
  reviewer: EffectiveOpeningReviewer,
  decision: OpeningReviewDecision,
): OpeningReviewRecord {
  if (!reviewer ||
      reviewer.reviewerSource !== "CORE_AUTHENTICATED_ACTOR" ||
      reviewer.reviewCapabilityVerified !== true ||
      !validId(reviewer.reviewerStaffId) || !validId(reviewer.effectiveCenterId)) {
    fail("REVIEWER_EFFECTIVE_PERMISSION_REQUIRED");
  }
  if (!record || !validId(record.openingEvidenceId) || !validId(record.centerId) ||
      record.openingState !== "OPENED" || !Number.isSafeInteger(record.version) ||
      record.version < 1 || record.version >= Number.MAX_SAFE_INTEGER) {
    fail("VALID_OPENING_RECORD_REQUIRED");
  }
  if (reviewer.effectiveCenterId !== record.centerId) {
    fail("REVIEWER_CROSS_CENTER_DENIED");
  }
  if (!decision || !validId(decision.roundId) || !validId(decision.decisionKey) ||
      (decision.outcome !== "APPROVED" && decision.outcome !== "REJECTED") ||
      !validInstant(decision.decidedAt) || !Number.isSafeInteger(decision.expectedVersion)) {
    fail("INVALID_REVIEW_DECISION");
  }

  const rounds = record.rounds;
  if (!rounds || rounds.length === 0) fail("REVIEW_ROUND_REQUIRED");
  const round = rounds[rounds.length - 1];
  if (!round || !validId(round.roundId) || !validId(round.submittedByStaffId) ||
      !validInstant(round.submittedAt) || !Array.isArray(round.privateAssetIds) ||
      round.privateAssetIds.length === 0 || !round.privateAssetIds.every(validId)) {
    fail("VALID_PRIVATE_SUBMISSION_REQUIRED");
  }
  if (decision.roundId !== round.roundId) {
    fail("ONLY_LATEST_ROUND_REVIEWABLE");
  }
  if (round.submittedByStaffId === reviewer.reviewerStaffId) {
    fail("SELF_REVIEW_DENIED_PENDING_FOUNDER_POLICY");
  }
  const reason = normalizedReason(decision.reason);
  if (decision.outcome === "REJECTED" && reason.length < 8) {
    fail("ACTIONABLE_REJECTION_REASON_REQUIRED");
  }
  if (new Date(decision.decidedAt).getTime() < new Date(round.submittedAt).getTime()) {
    fail("REVIEW_PREDATES_SUBMISSION");
  }

  // A committed duplicate decision receipt is idempotent even when the
  // original request's expectedVersion is now stale; it must be identical.
  if (round.status !== "PENDING") {
    if (round.decisionKey === decision.decisionKey &&
        round.status === decision.outcome &&
        (round.reason ?? "") === reason &&
        round.reviewedByStaffId === reviewer.reviewerStaffId &&
        round.reviewedAt === decision.decidedAt) return record;
    fail("ROUND_ALREADY_REVIEWED");
  }
  if (decision.expectedVersion !== record.version) {
    fail("REVIEW_VERSION_CONFLICT");
  }

  const reviewedRound: OpeningReviewRound = Object.freeze({
    ...round,
    status: decision.outcome,
    reviewedByStaffId: reviewer.reviewerStaffId,
    reviewedAt: decision.decidedAt,
    reason,
    decisionKey: decision.decisionKey,
  });
  return Object.freeze({
    ...record,
    openingState: "OPENED" as const,
    version: record.version + 1,
    rounds: Object.freeze([...rounds.slice(0, -1), reviewedRound]),
  });
}
