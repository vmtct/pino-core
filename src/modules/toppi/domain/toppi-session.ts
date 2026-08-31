import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { ToppiDeliverySlotId, ToppiEnrollmentId, ToppiInstructionalBand, ToppiLevel, ToppiLevelPackageId, ToppiProgramCode, ToppiProgramStage } from "./toppi-enrollment";

export type ToppiSessionId = CanonicalId<"toppi_session">;
export type ToppiAttendanceId = CanonicalId<"toppi_attendance">;
export type ToppiLearnerUnitId = CanonicalId<"toppi_learner_unit">;
export type ToppiSessionStatus = "SCHEDULED" | "DELIVERED" | "CANCELLED";
export type ToppiAttendanceOutcome = "PRESENT" | "ABSENT";

export interface ToppiSession {
  id: ToppiSessionId;
  deliverySlotId: ToppiDeliverySlotId;
  centerId: CanonicalId<"center">;
  localDate: string;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
  scheduledStartsAt: string;
  scheduledEndsAt: string;
  timeZone: string;
  status: ToppiSessionStatus;
  revision: number;
  materializedAt: string;
}

export interface ToppiAttendance {
  id: ToppiAttendanceId;
  enrollmentId: ToppiEnrollmentId;
  sessionId: ToppiSessionId;
  outcome: ToppiAttendanceOutcome;
  recordedByUserId: CanonicalId<"access_user">;
  recordedAt: string;
  version: number;
  correctedByUserId: CanonicalId<"access_user"> | null;
  correctedAt: string | null;
  correctionReason: string | null;
}

export interface ToppiLearnerUnit {
  id: ToppiLearnerUnitId;
  levelPackageId: ToppiLevelPackageId;
  enrollmentId: ToppiEnrollmentId;
  sessionId: ToppiSessionId;
  attendanceId: ToppiAttendanceId;
  ordinal: number;
  settledAt: string;
}

export interface ToppiAttendanceSettlement {
  session: ToppiSession;
  attendance: ToppiAttendance;
  learnerUnit: ToppiLearnerUnit;
  remainingUnits: number;
  packageStatus: "ACTIVE" | "COMPLETED";
  enrollmentLifecycle: "ACTIVE" | "COMPLETED";
  programComplete: boolean;
}

export interface ToppiRosterEntry {
  enrollmentId: ToppiEnrollmentId;
  student: { id: CanonicalId<"student_profile">; displayName: string };
  program: ToppiProgramCode;
  level: ToppiLevel;
  stage: ToppiProgramStage;
  instructionalBand: ToppiInstructionalBand;
  package: { id: ToppiLevelPackageId; consumedUnits: number; remainingUnits: number; nextOrdinal: number };
  attendance: ToppiAttendance | null;
  settlementAllowed: boolean;
}
