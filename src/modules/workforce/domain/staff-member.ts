import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type StaffMemberStatus = "active" | "inactive";

export interface StaffMember {
  id: CanonicalId<"staff_member">;
  displayLabel: string;
  status: StaffMemberStatus;
  createdAt: string;
  updatedAt: string;
}

export interface StaffMemberAccessProof {
  staffMemberId: CanonicalId<"staff_member">;
  active: boolean;
}
