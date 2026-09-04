import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CenterId } from "../../center/domain/center";
import type { ShiftAssignmentId } from "./shift-operations";
import type { TimekeepingSessionId } from "./timekeeping";

export const STAFF_DUTY_OBLIGATION_TYPES = [
  "SHIFT_BRIEFING_ACKNOWLEDGEMENT",
  "SHIFT_ASSIGNMENT_ACKNOWLEDGEMENT",
  "START_OF_SHIFT_READINESS",
  "LEARNING_SESSION_ATTENDANCE_SETTLEMENT",
  "CLASSROOM_DIARY_COMPLETION",
  "WORK_SUBMISSION",
  "CLEANUP_EVIDENCE",
  "INCIDENT_HANDOFF",
  "SHIFT_HANDOFF_NOTE",
] as const;

export type StaffDutyObligationType = (typeof STAFF_DUTY_OBLIGATION_TYPES)[number];
export type StaffDutyGateAction = "CHECK_IN" | "TIMED_MILESTONE" | "CHECK_OUT";
export type StaffDutyObligationKind = "ACKNOWLEDGEMENT" | "SETTLEMENT" | "SUBMISSION" | "EVIDENCE" | "HANDOFF";
export type StaffDutyObligationStatus = "PENDING" | "SATISFIED" | "WAIVED" | "BLOCKED";
export type StaffDutyGateMode = "ADVISORY" | "ENFORCED";
export type StaffDutySourceAvailability = "AVAILABLE" | "UNAVAILABLE";

export interface StaffDutyObligation {
  obligationId: string;
  action: StaffDutyGateAction;
  kind: StaffDutyObligationKind;
  timekeepingSessionId?: TimekeepingSessionId | null;
  type: string;
  sourceDomain: string;
  sourceRef: string;
  status: StaffDutyObligationStatus;
  blocking: boolean;
  requiredBy: string;
  requiredAt?: string | null;
  dueAt?: string | null;
  blockingAt?: string | null;
  milestoneRef?: string | null;
  resolvedAt?: string | null;
  resolutionRef?: string | null;
}

export interface StaffDutyGateContext {
  action: StaffDutyGateAction;
  staffMemberId: CanonicalId<"staff_member">;
  centerId: CenterId;
  workDate: string;
  now: string;
  assignmentId?: ShiftAssignmentId | null;
  timekeepingSessionId?: TimekeepingSessionId | null;
  milestoneRef?: string | null;
  mode: StaffDutyGateMode;
}

export type StaffDutyGateBlockerCode =
  | "UNRESOLVED_OBLIGATION"
  | "UNKNOWN_OBLIGATION_TYPE"
  | "CONFLICTING_OBLIGATION"
  | "SOURCE_UNAVAILABLE"
  | "INVALID_GATE_CONTEXT"
  | "INVALID_OBLIGATION_SCOPE"
  | "INVALID_OBLIGATION_TIMING"
  | "SOURCE_PROVENANCE_MISMATCH";

export interface StaffDutyGateBlocker {
  code: StaffDutyGateBlockerCode;
  obligationKey?: string;
  obligationType?: string;
  sourceDomain?: string;
  sourceRef?: string;
}

export interface StaffDutyGateEvaluation {
  action: StaffDutyGateAction;
  timekeepingSessionId?: TimekeepingSessionId | null;
  milestoneRef?: string | null;
  mode: StaffDutyGateMode;
  allowed: boolean;
  obligations: ReadonlyArray<StaffDutyObligation>;
  blockers: ReadonlyArray<StaffDutyGateBlocker>;
  unavailableSources: ReadonlyArray<string>;
}

export interface StaffDutyObligationSnapshot {
  sourceAvailability: StaffDutySourceAvailability;
  sourceDomain: string;
  obligations: ReadonlyArray<StaffDutyObligation>;
}

export interface StaffDutyObligationSource {
  readonly sourceDomain: string;
  listForGate(context: StaffDutyGateContext): Promise<ReadonlyArray<StaffDutyObligation>>;
}