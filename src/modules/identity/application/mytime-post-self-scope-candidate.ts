/** PAP-2391 v2.2: unmounted self-owned Post consistency projection.
 * Requires fresh server-owned authenticated principal and identity facts.
 * Center is stored provenance, not a current business entitlement.
 * Publication, revocation and protected media remain separate checks.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";

export type MyTimeSelfScopeFacts = Readonly<{
  principal: Readonly<{ principalType: string; parentUserId: string }>;
  parentPersonRows: readonly Readonly<{
    parentUserId: string; personId: string; parentStatus: string;
  }>[];
  post: Readonly<{
    id: string; subjectPersonId: string; centerId: string;
    programKey: string; studentId: string | null;
  }>;
}>;

export type MyTimeSelfScopeCandidate = Readonly<{
  programKey: "MYTIME"; personId: string; centerId: string; postId: string;
}>;

/** Exact own Person match; this does not establish authentication or publication. */
export function projectMyTimeSelfScopeCandidate(
  facts: MyTimeSelfScopeFacts,
): MyTimeSelfScopeCandidate | null {
  const { principal, parentPersonRows, post } = facts;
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

  return Object.freeze({
    programKey: "MYTIME", personId: identity.personId,
    centerId: post.centerId, postId: post.id,
  });
}
