/**
 * PAP-2391 / PNR-IDENTITY: unmounted MyTime self-scope consistency candidate.
 * Inputs must come from fresh independent server-side readers.
 * This function neither authenticates nor authorizes; the caller must verify
 * current session, Center authority, publication and protected media separately.
 * No Guest record, purchase, workshop or reviewer flag confers this scope.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";

export type MyTimeSelfScopeFacts = Readonly<{
  principal: Readonly<{ principalType: string; parentUserId: string }>;
  parentPersonRows: readonly Readonly<{
    parentUserId: string; personId: string; parentStatus: string;
  }>[];
  verifiedCenterRows: readonly Readonly<{
    personId: string; centerId: string; centerStatus: string;
  }>[];
  post: Readonly<{
    id: string; subjectPersonId: string; centerId: string;
    programKey: string; studentId: string | null;
  }>;
}>;

export type MyTimeSelfScopeCandidate = Readonly<{
  programKey: "MYTIME"; personId: string; centerId: string; postId: string;
}>;

/** Exact subject and Center matching, never a publication or access decision. */
export function projectMyTimeSelfScopeCandidate(
  facts: MyTimeSelfScopeFacts,
): MyTimeSelfScopeCandidate | null {
  const { principal, parentPersonRows, verifiedCenterRows, post } = facts;
  if (principal.principalType !== "PARENT_USER" ||
      !isCanonicalId(principal.parentUserId) ||
      !isCanonicalId(post.id) || !isCanonicalId(post.subjectPersonId) ||
      !isCanonicalId(post.centerId) || post.programKey !== "MYTIME" ||
      post.studentId !== null) return null;

  const identities = parentPersonRows.filter(row => row.parentUserId === principal.parentUserId);
  if (identities.length !== 1) return null;
  const identity = identities[0]!;
  if (identity.parentStatus !== "ACTIVE" || !isCanonicalId(identity.personId) ||
      identity.personId !== post.subjectPersonId) return null;

  const centers = verifiedCenterRows.filter(row => row.personId === identity.personId);
  if (centers.some(row => !isCanonicalId(row.centerId)) ||
      new Set(centers.map(row => row.centerId)).size !== centers.length) return null;
  const center = centers.find(row => row.centerId === post.centerId);
  if (!center || center.centerStatus !== "active") return null;

  return Object.freeze({
    programKey: "MYTIME", personId: identity.personId,
    centerId: post.centerId, postId: post.id,
  });
}
