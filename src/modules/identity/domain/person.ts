import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type PersonId = CanonicalId<"person">;

export interface Person {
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
