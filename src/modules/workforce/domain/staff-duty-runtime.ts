import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { LearningSpaceId, RunningClassId } from "../../delivery/domain/topology";
import type { ShiftAssignmentId } from "./shift-operations";
import type { TimekeepingSessionId } from "./timekeeping";
import type { StaffDutyGateAction, StaffDutyGateEvaluation, StaffDutyObligation } from "./staff-duty";

export interface StaffDutyBriefingItem {
  key: string;
  label: string;
  value: string;
  sourceDomain: string;
  sourceRef: string;
  critical: boolean;
}

export interface StaffDutyBriefing {
  briefingRef: string;
  revision: string;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  items: ReadonlyArray<StaffDutyBriefingItem>;
}

export interface StaffDutyAcknowledgement {
  id: CanonicalId<"staff_duty_acknowledgement">;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  briefingRef: string;
  briefingRevision: string;
  acknowledgedAt: string;
  actorUserId: CanonicalId<"access_user">;
}

export type StaffDutyCheckoutExceptionStatus = "REQUESTED" | "APPROVED";

export interface StaffDutyCheckoutException {
  id: CanonicalId<"staff_duty_checkout_exception">;
  timekeepingSessionId: TimekeepingSessionId;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  reason: string;
  obligationRefs: ReadonlyArray<string>;
  obligationSetHash: string;
  status: StaffDutyCheckoutExceptionStatus;
  requestedAt: string;
  requestedByUserId: CanonicalId<"access_user">;
  approvedAt: string | null;
  approvedByUserId: CanonicalId<"access_user"> | null;
  approvalProofRef: string | null;
  version: number;
}

export interface StaffDutyManagerApprovalProof {
  managerUserId: CanonicalId<"access_user">;
  verifiedAt: string;
  proofRef: string;
}

export interface StaffDutySpaceBoardSource {
  sourceId: CanonicalId<"staff_duty_instance_source">;
  responsibilityId: CanonicalId<"running_class_responsibility">;
  runningClass: { id: RunningClassId; operationalName: string };
  rootSessionId: CanonicalId<"session">;
  sessionId: CanonicalId<"session">;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
}

export interface StaffDutySpaceBoardItem {
  instanceId: CanonicalId<"staff_duty_instance">;
  shiftAssignmentId: ShiftAssignmentId;
  definitionRef: string;
  target: { type: "SPACE"; id: LearningSpaceId; displayName: string };
  timing: { startsLocal: string; endsLocal: string };
  sources: ReadonlyArray<StaffDutySpaceBoardSource>;
}

export interface StaffDutyBoardTimekeepingSession {
  id: TimekeepingSessionId;
  assignmentId: ShiftAssignmentId | null;
  status: "OPEN";
  workDate: string;
  checkInAt: string;
}

export interface StaffDutyBoard {
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  phase: StaffDutyGateAction;
  timekeepingSession: StaffDutyBoardTimekeepingSession | null;
  briefing: StaffDutyBriefing | null;
  acknowledgement: StaffDutyAcknowledgement | null;
  gate: StaffDutyGateEvaluation;
  duties: ReadonlyArray<StaffDutyObligation>;
  spaceDuties: ReadonlyArray<StaffDutySpaceBoardItem>;
  checkoutException: StaffDutyCheckoutException | null;
}

export interface StaffDutyBriefingSource {
  getBriefing(input: {
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    workDate: string;
  }): Promise<StaffDutyBriefing | null>;
}

export interface StaffDutyAcknowledgementRepository {
  find(input: {
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    workDate: string;
    briefingRef: string;
    briefingRevision: string;
  }): Promise<StaffDutyAcknowledgement | null>;
  createAcknowledgement(value: StaffDutyAcknowledgement): Promise<StaffDutyAcknowledgement>;
}

export interface StaffDutyCheckoutExceptionRepository {
  findLatestForSession(sessionId: TimekeepingSessionId): Promise<StaffDutyCheckoutException | null>;
  findById(id: CanonicalId<"staff_duty_checkout_exception">): Promise<StaffDutyCheckoutException | null>;
  createException(value: StaffDutyCheckoutException): Promise<StaffDutyCheckoutException>;
  approve(input: {
    id: CanonicalId<"staff_duty_checkout_exception">;
    expectedVersion: number;
    approvedAt: string;
    approvedByUserId: CanonicalId<"access_user">;
    approvalProofRef: string;
    expectedObligationSetHash: string;
  }): Promise<StaffDutyCheckoutException>;
}

export interface StaffDutyManagerApprovalAuthorizer {
  authorize(input: {
    proof: StaffDutyManagerApprovalProof;
    centerId: CenterId;
    targetStaffMemberId: CanonicalId<"staff_member">;
  }): Promise<void>;
}
