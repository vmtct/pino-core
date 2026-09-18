import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { ShiftAssignmentId, StaffShiftAssignment } from "./shift-operations";

export type UnscheduledCheckInRequestId = CanonicalId<"unscheduled_checkin_request">;
export type UnscheduledCheckInRequestStatus = "REQUESTED" | "APPROVED" | "DECLINED" | "CANCELLED";

export interface UnscheduledCheckInRequest {
  id: UnscheduledCheckInRequestId;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  reason: string;
  status: UnscheduledCheckInRequestStatus;
  requestedAt: string;
  requestedByUserId: CanonicalId<"access_user">;
  approvedAt: string | null;
  approvedByUserId: CanonicalId<"access_user"> | null;
  declinedAt: string | null;
  declinedByUserId: CanonicalId<"access_user"> | null;
  declineReason: string | null;
  generatedAssignmentId: ShiftAssignmentId | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export type UnscheduledCheckInSelfState =
  | { kind: "ELIGIBLE_ASSIGNMENT"; assignment: StaffShiftAssignment }
  | { kind: "NO_ELIGIBLE_ASSIGNMENT"; request: null }
  | { kind: "REQUESTED" | "DECLINED" | "APPROVED" | "CANCELLED"; request: UnscheduledCheckInRequest };

export interface UnscheduledCheckInReplay {
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
