import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type StaffMemberStatus = "active" | "inactive";

export interface StaffMember {
  id: CanonicalId<"staff_member">;
  displayLabel: string;
  status: StaffMemberStatus;
  createdAt: string;
  updatedAt: string;
}

export interface StaffOperationalProfile {
  staffMemberId: CanonicalId<"staff_member">;
  email: string | null;
  mobile: string | null;
  employmentType: string | null;
  department: string | null;
  roleLabel: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  governmentId: string | null;
  governmentIdIssueDate: string | null;
  governmentIdIssuePlace: string | null;
  legalAddress: string | null;
  startDate: string | null;
  appAccess: string | null;
  companionAccess: boolean;
}

export interface StaffMemberAccessProof {
  staffMemberId: CanonicalId<"staff_member">;
  active: boolean;
}
