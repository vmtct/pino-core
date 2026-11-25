/**
 * PAP-2388 / PNR-APP-HUB: unmounted scope contract candidate.
 * Inputs are fresh, server-owned facts from the existing Identity readers.
 * This projection is NOT authentication or authorization, is not a grant,
 * and must never be used to return a Post or media object by itself.
 * Publication, producer/reader Center semantics, MyTime, query-time revalidation
 * and protected delivery are separate unresolved PAP-1854 contracts.
 */
import { isCanonicalId } from "../../../platform/ids/canonical-id";

export type AfterschoolScopeFacts = Readonly<{
  principal: Readonly<{ principalType: string; parentUserId: string }>;
  memberStudents: Readonly<{
    parentUserId: string;
    students: readonly Readonly<{ id: string; centers: readonly Readonly<{ id: string }>[] }>[];
  }>;
  studentPersonRows: readonly Readonly<{ studentId: string; personId: string; status: string }>[];
  selection: Readonly<{ studentId: string; centerId: string }>;
}>;

export type AfterschoolScopeCandidate = Readonly<{
  programKey: "AFTERSCHOOL";
  studentId: string;
  personId: string;
  centerId: string;
}>;

/** Exact projection of current canonical member facts; no live I/O or policy grant. */
export function projectAfterschoolScopeCandidate(
  facts: AfterschoolScopeFacts,
): AfterschoolScopeCandidate | null {
  const { principal, memberStudents, studentPersonRows, selection } = facts;
  if (principal.principalType !== "PARENT_USER" ||
      !isCanonicalId(principal.parentUserId) ||
      memberStudents.parentUserId !== principal.parentUserId ||
      !isCanonicalId(selection.studentId) ||
      !isCanonicalId(selection.centerId)) return null;

  const matches = memberStudents.students.filter(row => row.id === selection.studentId);
  if (matches.length !== 1) return null;
  const member = matches[0]!;
  const centers = member.centers.map(center => center.id);
  if (centers.some(id => !isCanonicalId(id)) ||
      new Set(centers).size !== centers.length ||
      !centers.includes(selection.centerId)) return null;

  const identities = studentPersonRows.filter(row => row.studentId === selection.studentId);
  if (identities.length !== 1) return null;
  const identity = identities[0]!;
  if (identity.status !== "ACTIVE" || !isCanonicalId(identity.personId)) return null;

  return Object.freeze({
    programKey: "AFTERSCHOOL",
    studentId: selection.studentId,
    personId: identity.personId,
    centerId: selection.centerId,
  });
}
