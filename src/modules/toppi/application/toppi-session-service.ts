import type { RequestContext } from "../../../app/request-context";
import type { CenterService } from "../../center/application/center-service";
import type { CenterHouseClosureReader } from "../../delivery/application/center-house-closure-reader";
import { isoWeekday, localWindowToUtc } from "../../delivery/domain/occurrence";
import type { ToppiLearnerEligibilityReader } from "../../identity/application/toppi-learner-eligibility-reader";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { CommandReplayEvidence } from "../../../transport/command-replay-evidence";
import { canonicalToppiInstant, canonicalToppiLocalDate, deriveToppiInstructionalBand, deriveToppiProgramStage } from "../domain/toppi-enrollment";
import type { ToppiAttendance, ToppiAttendanceId, ToppiAttendanceOutcome, ToppiAttendanceSettlement, ToppiRosterEntry, ToppiSession, ToppiSessionId } from "../domain/toppi-session";
import type { ToppiEnrollmentRepository } from "./toppi-enrollment-repository";
import type { ToppiSessionRepository } from "./toppi-session-repository";

interface CommandInput extends CommandReplayEvidence {
  actorUserId: CanonicalId<"access_user">;
}

export class ToppiSessionService {
  constructor(
    private readonly repository: ToppiSessionRepository,
    private readonly enrollments: ToppiEnrollmentRepository,
    private readonly learners: ToppiLearnerEligibilityReader,
    private readonly centers: CenterService,
    private readonly closures: CenterHouseClosureReader,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async materializeDay(context: RequestContext, input: CommandInput & { centerId: CanonicalId<"center"> }, localDateValue: string): Promise<ToppiSession[]> {
    const localDate = canonicalToppiLocalDate(localDateValue, "localDate");
    const replayed = await this.repository.replayMaterializeDay(input, input.centerId, localDate);
    if (replayed) return replayed;
    const center = await this.centers.requireActiveCenter(input.centerId);
    const closed = await this.closures.isClosed(input.centerId, localDate);
    const weekday = isoWeekday(localDate);
    const slots = await this.enrollments.listSlots(input.centerId, localDate);
    const plans = closed ? [] : slots.filter(slot => slot.status === "ACTIVE" && slot.weekdayIso === weekday).map(slot => {
      const interval = localWindowToUtc(localDate, slot.startsLocal, slot.endsLocal, center.timeZone);
      return {
        deliverySlotId: slot.id,
        centerId: input.centerId,
        localDate,
        scheduledStartsLocal: slot.startsLocal,
        scheduledEndsLocal: slot.endsLocal,
        scheduledStartsAt: interval.utcInterval.startsAt,
        scheduledEndsAt: interval.utcInterval.endsAt,
        timeZone: center.timeZone,
      };
    });
    return this.repository.materializeDay({ ...input, context, localDate, plans, closed });
  }

  async listDay(centerId: CanonicalId<"center">, localDateValue: string): Promise<ToppiSession[]> {
    const localDate = canonicalToppiLocalDate(localDateValue, "localDate");
    await this.centers.requireActiveCenter(centerId);
    if (await this.closures.isClosed(centerId, localDate)) return [];
    return this.repository.listSessions(centerId, localDate);
  }

  async getSession(id: ToppiSessionId): Promise<ToppiSession> {
    const value = await this.repository.getSession(id);
    if (!value) notFound("Toppi Session");
    return value;
  }

  async getAttendance(id: ToppiAttendanceId): Promise<ToppiAttendance> {
    const value = await this.repository.getAttendance(id);
    if (!value) notFound("Toppi Attendance");
    return value;
  }

  async roster(sessionId: ToppiSessionId): Promise<{ session: ToppiSession; entries: ToppiRosterEntry[] }> {
    const session = await this.getSession(sessionId);
    if (await this.closures.isClosed(session.centerId, session.localDate)) sessionClosed();
    const effectiveAt = canonicalToppiInstant(this.clock().toISOString(), "effectiveAt");
    const records = await this.repository.listRoster(session.id);
    const entries = await Promise.all(records.map(async record => {
      const learner = await this.learners.getEligibility(record.studentProfileId, effectiveAt);
      if (!learner) notFound("Toppi learner");
      return {
        enrollmentId: record.enrollmentId,
        student: { id: learner.student.id, displayName: learner.student.displayName },
        program: record.program,
        level: record.level,
        stage: deriveToppiProgramStage(record.program, record.level),
        instructionalBand: deriveToppiInstructionalBand(record.level),
        package: {
          id: record.packageId,
          consumedUnits: record.consumedUnits,
          remainingUnits: record.remainingUnits,
          nextOrdinal: Math.min(12, record.consumedUnits + 1),
        },
        attendance: record.attendance,
        settlementAllowed: record.attendance === null && record.remainingUnits > 0 && session.status !== "CANCELLED" && Date.parse(effectiveAt) >= Date.parse(session.scheduledStartsAt),
      } satisfies ToppiRosterEntry;
    }));
    return { session, entries };
  }

  async recordAttendance(context: RequestContext, input: CommandInput & { sessionId: ToppiSessionId; enrollmentId: CanonicalId<"toppi_enrollment">; outcome: ToppiAttendanceOutcome; recordedAt: string }): Promise<ToppiAttendanceSettlement> {
    const session = await this.getSession(input.sessionId);
    if (await this.closures.isClosed(session.centerId, session.localDate)) sessionClosed();
    const recordedAt = canonicalToppiInstant(input.recordedAt, "recordedAt");
    const roster = await this.repository.listRoster(session.id);
    if (!roster.some(entry => entry.enrollmentId === input.enrollmentId)) attendanceInvalid();
    return this.repository.recordAttendance({ ...input, context, recordedAt });
  }

  async correctAttendance(context: RequestContext, input: CommandInput & { attendanceId: ToppiAttendanceId; expectedVersion: number; outcome: ToppiAttendanceOutcome; reason: string }): Promise<ToppiAttendance> {
    const current = await this.getAttendance(input.attendanceId);
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1 || current.version !== input.expectedVersion) stale();
    if (current.outcome === input.outcome) attendanceInvalid();
    const reason = requiredText(input.reason, "reason", 500);
    const correctedAt = canonicalToppiInstant(this.clock().toISOString(), "correctedAt");
    return this.repository.correctAttendance({ ...input, context, reason, correctedAt });
  }
}

function requiredText(value: string, field: string, max: number): string {
  const result = value.trim();
  if (!result || result.length > max) throw new DomainError({ code: ErrorCode.InvalidInput, message: `Toppi ${field} is invalid`, category: "validation", httpStatus: 400 });
  return result;
}
function notFound(subject: string): never { throw new DomainError({ code: ErrorCode.NotFound, message: `${subject} was not found`, category: "not_found", httpStatus: 404 }); }
function sessionClosed(): never { throw new DomainError({ code: ErrorCode.ToppiSessionClosed, message: "Toppi Session is suppressed by a Center-wide closure", category: "conflict", httpStatus: 409 }); }
function attendanceInvalid(): never { throw new DomainError({ code: ErrorCode.ToppiAttendanceInvalidState, message: "Toppi Attendance cannot be settled in the current state", category: "conflict", httpStatus: 409 }); }
function stale(): never { throw new DomainError({ code: ErrorCode.ToppiStaleRevision, message: "Toppi revision is stale", category: "conflict", httpStatus: 409 }); }
