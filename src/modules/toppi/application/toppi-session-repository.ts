import type { RequestContext } from "../../../app/request-context";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import type { ToppiDeliverySlotId, ToppiEnrollmentId, ToppiLevel, ToppiLevelPackageId, ToppiProgramCode } from "../domain/toppi-enrollment";
import type { ToppiAttendance, ToppiAttendanceId, ToppiAttendanceOutcome, ToppiAttendanceSettlement, ToppiSession, ToppiSessionId } from "../domain/toppi-session";

export interface ToppiMaterializationPlan {
  deliverySlotId: ToppiDeliverySlotId;
  centerId: CanonicalId<"center">;
  localDate: string;
  scheduledStartsLocal: string;
  scheduledEndsLocal: string;
  scheduledStartsAt: string;
  scheduledEndsAt: string;
  timeZone: string;
}

export interface ToppiRosterRecord {
  enrollmentId: ToppiEnrollmentId;
  studentProfileId: CanonicalId<"student_profile">;
  program: ToppiProgramCode;
  level: ToppiLevel;
  packageId: ToppiLevelPackageId;
  consumedUnits: number;
  remainingUnits: number;
  attendance: ToppiAttendance | null;
}

interface CommandBase extends CommandReplayEvidence {
  context: RequestContext;
  actorUserId: CanonicalId<"access_user">;
}

export interface MaterializeToppiDayRecord extends CommandBase {
  centerId: CanonicalId<"center">;
  localDate: string;
  plans: ToppiMaterializationPlan[];
  closed: boolean;
}

export interface RecordToppiAttendanceRecord extends CommandBase {
  sessionId: ToppiSessionId;
  enrollmentId: ToppiEnrollmentId;
  outcome: ToppiAttendanceOutcome;
  recordedAt: string;
}

export interface CorrectToppiAttendanceRecord extends CommandBase {
  attendanceId: ToppiAttendanceId;
  expectedVersion: number;
  outcome: ToppiAttendanceOutcome;
  reason: string;
  correctedAt: string;
}

export interface ToppiSessionRepository {
  replayMaterializeDay(input: CommandReplayEvidence & { actorUserId: CanonicalId<"access_user"> }, centerId: CanonicalId<"center">, localDate: string): Promise<ToppiSession[] | null>;
  getSession(id: ToppiSessionId): Promise<ToppiSession | null>;
  listSessions(centerId: CanonicalId<"center">, localDate: string): Promise<ToppiSession[]>;
  listRoster(sessionId: ToppiSessionId): Promise<ToppiRosterRecord[]>;
  getAttendance(id: ToppiAttendanceId): Promise<ToppiAttendance | null>;
  materializeDay(input: MaterializeToppiDayRecord): Promise<ToppiSession[]>;
  recordAttendance(input: RecordToppiAttendanceRecord): Promise<ToppiAttendanceSettlement>;
  correctAttendance(input: CorrectToppiAttendanceRecord): Promise<ToppiAttendance>;
}
