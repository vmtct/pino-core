// PAP-2358 · HO Manual Staff Creation / WFM-STAFF.
// Pure reconciliation policy; does not read/write canonical records or grant Access.
import type { ManualStaffProfile } from "./manual-staff-profile";
import type { Person } from "../modules/identity/domain/person";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";

export interface ManualStaffPersonSnapshot {
  person: Pick<Person, "id" | "mobile" | "fullName" | "gender" | "birthYear" | "birthMonth" | "birthDay" | "birthPrecision" | "version">;
  hasStaffLink: boolean;
}
export type ManualStaffPersonIntent =
  | { kind: "CREATE_NEW" }
  | { kind: "LINK_EXISTING"; personId: Person["id"]; expectedVersion: number };

function conflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Manual Staff Person linkage conflicts with canonical identity", category: "conflict", httpStatus: 409 });
}

/**
 * Snapshot must be obtained by the authorized caller for the explicit ID or exact normalized phone.
 * An exact phone collision is never implicit authorization to link. Existing Person fields are not overwritten.
 * The eventual atomic writer must recheck snapshot version/phone and uniqueness at commit.
 */
export function resolveManualStaffPersonIntent(profile: ManualStaffProfile, snapshot: ManualStaffPersonSnapshot | null): ManualStaffPersonIntent {
  if (profile.existingPersonId === null) {
    if (snapshot !== null) conflict();
    return { kind: "CREATE_NEW" };
  }
  if (snapshot === null || snapshot.hasStaffLink) conflict();
  const p = snapshot.person;
  if (p.id !== profile.existingPersonId || p.mobile !== profile.mobile || !Number.isSafeInteger(p.version) || p.version < 1) conflict();
  // Do not reconcile differences silently; incomplete optional Person facts may remain incomplete.
  if (p.fullName !== null && p.fullName.normalize("NFC").trim() !== profile.displayLabel.normalize("NFC")) conflict();
  const demographics = profile.personDemographics;
  if (p.gender !== null && demographics.gender != null && p.gender !== demographics.gender) conflict();
  if (profile.dateOfBirth !== null) {
    if (p.birthYear !== null && p.birthYear !== demographics.birthYear) conflict();
    if (p.birthMonth !== null && p.birthMonth !== demographics.birthMonth) conflict();
    if (p.birthDay !== null && p.birthDay !== demographics.birthDay) conflict();
  }
  return { kind: "LINK_EXISTING", personId: p.id, expectedVersion: p.version };
}
