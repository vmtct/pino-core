// PAP-2029 / PNR-WISH: reversal preparation, NOT an authorization or transaction boundary.
import type { PlsWishPity } from "./pls-wish-plan";

export interface WishGrantEvidence {
  readonly itemId: string;
  readonly eventId: string;
  readonly revision: number;
}
export interface WishReversalReceipt {
  readonly eventId: string;
  readonly selfId: string;
  readonly unitCost: number;
  readonly count: number;
  readonly pityBefore: PlsWishPity;
  readonly pityAfter: PlsWishPity;
  readonly pityRevision: number;
  readonly outcomes: readonly { ordinal: number; itemId: string; duplicate: boolean; grant: WishGrantEvidence | null }[];
}
export interface WishCurrentOwner {
  readonly itemId: string;
  readonly status: "ACTIVE" | "REVOKED";
  readonly revision: number;
  readonly provenance: string;
  readonly grantEventId: string;
  readonly dependent: boolean;
}
export interface WishReversalState {
  readonly selfId: string;
  readonly selfVersion: number;
  readonly pityHeadEventId: string;
  readonly pityRevision: number;
  readonly pity: PlsWishPity;
  readonly alreadyReversed: boolean;
  readonly owners: readonly WishCurrentOwner[];
}

const positive = (n: number): boolean => Number.isSafeInteger(n) && n > 0;
const nonempty = (s: string): boolean => typeof s === "string" && s.trim().length > 0;
function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function sameScope(a: PlsWishPity, b: PlsWishPity): boolean {
  return a.learnerId === b.learnerId && a.centerId === b.centerId && a.familyId === b.familyId;
}
function samePity(a: PlsWishPity, b: PlsWishPity): boolean {
  return sameScope(a,b) && a.since4 === b.since4 && a.since5 === b.since5 && a.guarantee === b.guarantee;
}
function validPity(p: PlsWishPity): boolean {
  return nonempty(p.learnerId) && nonempty(p.centerId) && nonempty(p.familyId)
    && Number.isSafeInteger(p.since4) && p.since4 >= 0 && Number.isSafeInteger(p.since5)
    && p.since5 >= p.since4 && typeof p.guarantee === "boolean";
}

// Resolve receipt and current owner/dependency evidence server-side. The caller must
// revalidate all expected versions, exact grant event identity and dependencies inside
// a single SQL transaction, not use this result as permission or a standalone refund.
export function preparePlsWishReversal(receipt: WishReversalReceipt, state: WishReversalState, reason: string) {
  assert(nonempty(reason) && reason.trim().length <= 1000, "WISH_REVERSAL_REASON_REQUIRED");
  assert(nonempty(receipt.eventId) && nonempty(receipt.selfId) && receipt.selfId === state.selfId
    && positive(state.selfVersion) && state.selfVersion < Number.MAX_SAFE_INTEGER, "WISH_REVERSAL_SCOPE_CONFLICT");
  assert(!state.alreadyReversed, "WISH_ALREADY_REVERSED");
  assert(positive(receipt.unitCost) && positive(receipt.count) && receipt.count <= 10
    && receipt.outcomes.length === receipt.count && positive(receipt.unitCost * receipt.count), "WISH_REVERSAL_RECEIPT_INVALID");
  assert(validPity(receipt.pityBefore) && validPity(receipt.pityAfter) && validPity(state.pity)
    && sameScope(receipt.pityBefore, receipt.pityAfter), "WISH_REVERSAL_RECEIPT_INVALID");
  assert(positive(receipt.pityRevision) && receipt.pityRevision < Number.MAX_SAFE_INTEGER
    && state.pityRevision === receipt.pityRevision && state.pityHeadEventId === receipt.eventId
    && samePity(state.pity,receipt.pityAfter), "WISH_REVERSAL_PITY_DEPENDENCY");
  const seen = new Set<string>();
  const eventIds = new Set<string>();
  const owners = new Map(state.owners.map(o => [o.itemId, o]));
  assert(owners.size === state.owners.length, "WISH_REVERSAL_OWNER_EVIDENCE_INVALID");
  const revoke: WishGrantEvidence[] = [];
  for (const [index, outcome] of receipt.outcomes.entries()) {
    assert(outcome.ordinal === index + 1 && nonempty(outcome.itemId)
      && typeof outcome.duplicate === "boolean", "WISH_REVERSAL_RECEIPT_INVALID");
    if (outcome.duplicate) {
      assert(outcome.grant === null, "WISH_REVERSAL_RECEIPT_INVALID");
    } else {
      const grant = outcome.grant;
      assert(!seen.has(outcome.itemId) && grant !== null && grant.itemId === outcome.itemId
        && nonempty(grant.eventId) && positive(grant.revision) && grant.revision < Number.MAX_SAFE_INTEGER
        && !eventIds.has(grant.eventId), "WISH_REVERSAL_RECEIPT_INVALID");
      const owner = owners.get(outcome.itemId);
      assert(owner !== undefined && owner.status === "ACTIVE" && owner.provenance === "WISH_DRAW"
        && owner.revision === grant.revision && owner.grantEventId === grant.eventId
        && owner.dependent === false, "WISH_REVERSAL_OWNERSHIP_DEPENDENCY");
      eventIds.add(grant.eventId);
      revoke.push({...grant});
    }
    seen.add(outcome.itemId);
  }
  return { eventId: receipt.eventId, selfId: receipt.selfId, expectedSelfVersion: state.selfVersion,
    expectedPityRevision: receipt.pityRevision, expectedPityHeadEventId: receipt.eventId,
    restorePity: {...receipt.pityBefore}, refund: receipt.unitCost * receipt.count, revoke,
    reason: reason.trim() };
}
