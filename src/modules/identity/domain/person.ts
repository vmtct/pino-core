import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type PersonId = CanonicalId<"person">;
export type PersonGender = "MALE" | "FEMALE";
export type PersonBirthPrecision = "UNKNOWN" | "YEAR_ONLY" | "YEAR_MONTH" | "FULL_DATE";

export interface PersonDemographics {
  fullName: string | null;
  gender: PersonGender | null;
  birthYear: number | null;
  birthMonth: number | null;
  birthDay: number | null;
  birthPrecision: PersonBirthPrecision;
}

export interface Person extends PersonDemographics {
  id: PersonId;
  mobile: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface StudentPersonLink {
  studentProfileId: CanonicalId<"student_profile">;
  personId: PersonId;
  linkSource: "MIGRATION_STUDENT_COMPAT" | "STUDENT_PINORIA_PROVISIONING" | "EXPLICIT_PERSON_RECONCILIATION";
  createdAt: string;
}

export interface ParentPersonLink {
  parentUserId: CanonicalId<"parent_user">;
  personId: PersonId;
  linkSource: "PARENT_PINORIA_PROVISIONING" | "EXPLICIT_PERSON_RECONCILIATION";
  createdAt: string;
}

export interface StaffPersonLink {
  staffMemberId: CanonicalId<"staff_member">;
  personId: PersonId;
  linkSource: "STAFF_PINORIA_PROVISIONING" | "EXPLICIT_PERSON_RECONCILIATION";
  createdAt: string;
}
