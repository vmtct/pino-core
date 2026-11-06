/** PAP-1518 / SPEC-UNLOCK S2. BO Grant admission policy, no data writer.
 *
 * The BO transport MUST load and authenticate the actor's assigned Center,
 * active Student enrollment and real Specialty catalog from Core before calling.
 * These structural inputs are NOT authorization proofs when supplied by a client.
 * Durable grant creation must add atomic CAS, idempotency, receipt and audit.
 */
export type SpecialtyGrantDenial =
  | "ACTOR_NOT_MANAGER" | "CENTER_UNAUTHORIZED" | "STUDENT_CENTER_MISMATCH"
  | "STUDENT_INACTIVE" | "SPECIALTY_INACTIVE" | "PATH_MISMATCH"
  | "DATE_INVALID" | "HISTORICAL_START_UNDECIDED"
  | "PREREQUISITE_RESULT_UNAVAILABLE" | "PREREQUISITE_SPECIALTY_INCOMPLETE";

export class SpecialtyGrantAdmissionError extends Error {
  constructor(readonly code: SpecialtyGrantDenial) { super(code); this.name = "SpecialtyGrantAdmissionError"; }
}
export interface VerifiedBoGrantContext {
  actorRole: "MANAGER" | "STAFF" | "FOUNDER";
  authorizedCenterIds: ReadonlySet<string>;
  centerId: string;
  studentId: string;
  studentCenterId: string;
  studentStatus: "ACTIVE" | "INACTIVE";
  studentPathProgramId: string;
  currentLocalDate: string; // Derived on the Core server for requested Center.
}
export interface V2SpecialtyGrantCatalogFact {
  id: string;
  pathProgramId: string;
  status: "ACTIVE" | "DRAFT" | "ARCHIVED";
  prerequisiteSpecialtyIds: readonly string[];
}
export interface SpecialtyGrantCreateInput {
  studentId: string;
  centerId: string;
  specialtyId: string;
  startDate: string;
}
export interface AuthorizedPrerequisiteEvidence {
  /** false until PAP-1204 durable Result and PAP-1519 projection are verified. */
  sourceAvailable: boolean;
  completedSpecialtyIdsForVerifiedStudent: ReadonlySet<string>;
}
export interface SpecialtyGrantAdmission {
  studentId: string;
  centerId: string;
  specialtyId: string;
  startDate: string;
  effectiveNow: boolean;
}
function fail(code: SpecialtyGrantDenial): never { throw new SpecialtyGrantAdmissionError(code); }
function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(date + "T12:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/**
 * A scoped, create-only grant can be admitted without PAP-1204 if it has
 * zero prerequisite Specialties. Existing prereqs require real Result truth.
 * Historical (backdated) grant semantics have NOT been approved: fail closed.
 * Cross-Path grants are not silently grandfathered into the new V2 domain.
 */
export function admitStudentSpecialtyGrant(
  input: SpecialtyGrantCreateInput,
  verified: VerifiedBoGrantContext,
  specialty: V2SpecialtyGrantCatalogFact,
  prerequisites: AuthorizedPrerequisiteEvidence,
): SpecialtyGrantAdmission {
  if (verified.actorRole !== "MANAGER") fail("ACTOR_NOT_MANAGER");
  if (!verified.centerId || !verified.authorizedCenterIds.has(verified.centerId) ||
      input.centerId !== verified.centerId) fail("CENTER_UNAUTHORIZED");
  if (!verified.studentId || input.studentId !== verified.studentId ||
      verified.studentCenterId !== verified.centerId) fail("STUDENT_CENTER_MISMATCH");
  if (verified.studentStatus !== "ACTIVE") fail("STUDENT_INACTIVE");
  if (!specialty.id || input.specialtyId !== specialty.id || specialty.status !== "ACTIVE")
    fail("SPECIALTY_INACTIVE");
  if (!specialty.pathProgramId || specialty.pathProgramId !== verified.studentPathProgramId)
    fail("PATH_MISMATCH");
  if (!validDate(input.startDate) || !validDate(verified.currentLocalDate)) fail("DATE_INVALID");
  if (input.startDate < verified.currentLocalDate) fail("HISTORICAL_START_UNDECIDED");
  if (specialty.prerequisiteSpecialtyIds.length && !prerequisites.sourceAvailable)
    fail("PREREQUISITE_RESULT_UNAVAILABLE");
  if (!specialty.prerequisiteSpecialtyIds.every(id =>
    prerequisites.completedSpecialtyIdsForVerifiedStudent.has(id)))
    fail("PREREQUISITE_SPECIALTY_INCOMPLETE");
  return {
    studentId: verified.studentId, centerId: verified.centerId,
    specialtyId: specialty.id, startDate: input.startDate,
    effectiveNow: input.startDate === verified.currentLocalDate,
  };
}
