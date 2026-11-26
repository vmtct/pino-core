/** PAP-2400 / PNR-APP-HUB — unmounted editorial lifecycle contract.
 * Inputs are server-owned facts, not request DTOs or authorization.
 * Persisting a plan requires separately authorized atomic CAS, audit and receipt.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";

export type EditorialStatus = "DRAFT" | "PENDING_APPROVAL" | "PUBLISHED" | "HIDDEN";
export type EditorialAction = "PUBLISH" | "RETURN" | "HIDE" | "REPUBLISH";
export type EditorialScope = Readonly<{
  postId: string; personId: string; centerId: string;
  studentId: string | null; programKey: "AFTERSCHOOL" | "MYTIME";
}>;
export type EditorialState = Readonly<{
  scope: EditorialScope; status: EditorialStatus; version: number;
  submittedVersion: number | null; publishedVersion: number | null;
}>;
export type EditorialMedia = Readonly<{
  attachmentId: string; attachmentVersion: number; mediaAssetId: string;
}>;
export type EditorialSubmission = Readonly<{
  scope: EditorialScope; submittedVersion: number; media: readonly EditorialMedia[];
}>;
export type EditorialReview = Readonly<{
  scope: EditorialScope; submittedVersion: number; caption: string;
  // Ordered selection from the immutable submission; fresh READY proof is separate.
  media: readonly EditorialMedia[];
}>;
export type EditorialCommand = Readonly<{
  action: EditorialAction; expectedVersion: number; returnReason?: string;
}>;
export type EditorialPlan = Readonly<{
  status: EditorialStatus; version: number; returnReason: string | null;
  publication: Readonly<EditorialReview & { publishedVersion: number }> | null;
}>;
const version = (n: number) => Number.isSafeInteger(n) && n >= 1;
function scopeValid(s: EditorialScope): boolean {
  return [s.postId, s.personId, s.centerId].every(isCanonicalId) &&
    ((s.programKey === "AFTERSCHOOL" && s.studentId !== null && isCanonicalId(s.studentId)) ||
     (s.programKey === "MYTIME" && s.studentId === null));
}
function sameScope(a: EditorialScope, b: EditorialScope): boolean {
  return scopeValid(a) && scopeValid(b) && a.postId === b.postId &&
    a.personId === b.personId && a.centerId === b.centerId &&
    a.studentId === b.studentId && a.programKey === b.programKey;
}
function mediaValid(m: EditorialMedia): boolean {
  return isCanonicalId(m.attachmentId) && isCanonicalId(m.mediaAssetId) &&
    version(m.attachmentVersion) && m.attachmentVersion >= 2;
}
function uniqueMedia(media: readonly EditorialMedia[]): boolean {
  return media.length >= 1 && media.length <= 5 && media.every(mediaValid) &&
    new Set(media.map(m => m.attachmentId)).size === media.length &&
    new Set(media.map(m => m.mediaAssetId)).size === media.length;
}
function sameMedia(a: EditorialMedia, b: EditorialMedia): boolean {
  return a.attachmentId === b.attachmentId && a.attachmentVersion === b.attachmentVersion &&
    a.mediaAssetId === b.mediaAssetId;
}
// Does not grant member visibility. A persisted current PUBLISHED snapshot and
// fresh identity/Center + pinned READY media checks are still required at read time.
export function planEditorialTransition(
  state: EditorialState, command: EditorialCommand,
  submission?: EditorialSubmission, review?: EditorialReview,
): EditorialPlan | null {
  if (!scopeValid(state.scope) || !version(state.version) ||
      state.version >= Number.MAX_SAFE_INTEGER || command.expectedVersion !== state.version ||
      state.submittedVersion === null || !version(state.submittedVersion) ||
      state.submittedVersion < 2 || state.submittedVersion > state.version) return null;
  const pending = state.status === "PENDING_APPROVAL" && state.publishedVersion === null;
  const published = state.status === "PUBLISHED" && state.publishedVersion === state.version &&
    state.publishedVersion > state.submittedVersion;
  const hidden = state.status === "HIDDEN" && state.publishedVersion !== null &&
    version(state.publishedVersion) && state.publishedVersion < state.version &&
    state.publishedVersion > state.submittedVersion;
  const next = state.version + 1;
  if (command.action === "RETURN") {
    const reason = command.returnReason?.trim();
    return pending && reason && reason.length <= 2000 && !review && !submission
      ? Object.freeze({status:"DRAFT", version:next, returnReason:reason, publication:null}) : null;
  }
  if (command.returnReason !== undefined) return null;
  // Revocation must not depend on media being available or still READY.
  if (command.action === "HIDE") {
    return published && !submission && !review
      ? Object.freeze({status:"HIDDEN", version:next, returnReason:null, publication:null}) : null;
  }
  if (!((command.action === "PUBLISH" && pending) || (command.action === "REPUBLISH" && hidden)) ||
      !submission || !review || !sameScope(state.scope, submission.scope) ||
      !sameScope(state.scope, review.scope) || submission.submittedVersion !== state.submittedVersion ||
      review.submittedVersion !== state.submittedVersion || !uniqueMedia(submission.media) ||
      !uniqueMedia(review.media) || !review.media.every(m => submission.media.some(s => sameMedia(s, m))) ||
      typeof review.caption !== "string" || !review.caption.trim() || review.caption.length > 2000) return null;
  const publication = Object.freeze({scope:Object.freeze({...state.scope}), submittedVersion:state.submittedVersion,
    publishedVersion:next, caption:review.caption,
    media:Object.freeze(review.media.map(m => Object.freeze({...m})))});
  return Object.freeze({status:"PUBLISHED", version:next, returnReason:null, publication});
}
