import type { RequestContext } from "../../../app/request-context";
import type { AuditEvent } from "../../../platform/audit/audit-event";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { SessionId } from "../../delivery/domain/session";
import { conditionalAudit, participationAudit } from "./participation-support";

const MAX_ACTIVE_RESERVATIONS = 500;

type ReservationRow = { id: string; version: number };

export interface CalendarClosureParticipationSnapshot {
  hasParticipation: boolean;
  registrationsToCancel: number;
  bookingsToCancel: number;
}

export interface CalendarClosureParticipationPlan extends CalendarClosureParticipationSnapshot {
  statements: D1PreparedStatement[];
  guardAuditId: CanonicalId<"audit_event">;
}

export class CalendarClosureParticipationPlanner {
  constructor(private readonly db: D1Database) {}

  async inspect(sessionId: SessionId): Promise<CalendarClosureParticipationSnapshot> {
    const [participation, registrations, bookings] = await Promise.all([
      this.db.prepare(`SELECT 1 FROM session_participations WHERE session_id=? LIMIT 1`).bind(sessionId).first(),
      this.registrations(sessionId),
      this.bookings(sessionId),
    ]);
    return {
      hasParticipation: Boolean(participation),
      registrationsToCancel: registrations.length,
      bookingsToCancel: bookings.length,
    };
  }

  async plan(context: RequestContext, input: {
    sessionId: SessionId;
    actorUserId: CanonicalId<"access_user">;
    at: string;
    reason: string;
    calendarExclusionId: CanonicalId<"calendar_exclusion">;
  }): Promise<CalendarClosureParticipationPlan> {
    const [participation, registrations, bookings] = await Promise.all([
      this.db.prepare(`SELECT 1 FROM session_participations WHERE session_id=? LIMIT 1`).bind(input.sessionId).first(),
      this.registrations(input.sessionId),
      this.bookings(input.sessionId),
    ]);
    const hasParticipation = Boolean(participation);
    const statements: D1PreparedStatement[] = [];
    let mutationAuditCount = 0;
    for (const row of registrations) {
      const id = parseCanonicalId<"registration">(row.id);
      const event = participationAudit(context, "participation.registration_cancelled", "registration", id, {
        reason: input.reason,
        sessionId: input.sessionId,
        calendarExclusionId: input.calendarExclusionId,
      }, input.at);
      statements.push(
        this.db.prepare(`UPDATE registrations SET status='CANCELLED',cancelled_at=?,cancelled_by_user_id=?,cancellation_reason=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status IN ('SUBMITTED','CONFIRMED')`).bind(input.at, input.actorUserId, input.reason, input.at, id, row.version),
        conditionalAudit(this.db, event, "registrations", id, row.version + 1),
      );
      mutationAuditCount++;
    }
    for (const row of bookings) {
      const id = parseCanonicalId<"booking">(row.id);
      const event = participationAudit(context, "participation.booking_cancelled", "booking", id, {
        reason: input.reason,
        sessionId: input.sessionId,
        calendarExclusionId: input.calendarExclusionId,
      }, input.at);
      statements.push(
        this.db.prepare(`UPDATE bookings SET status='CANCELLED',cancelled_at=?,cancelled_by_user_id=?,cancellation_reason=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status IN ('REQUESTED','CONFIRMED')`).bind(input.at, input.actorUserId, input.reason, input.at, id, row.version),
        conditionalAudit(this.db, event, "bookings", id, row.version + 1),
      );
      mutationAuditCount++;
    }
    const guard = participationAudit(context, "participation.calendar_closure_reconciled", "session", input.sessionId, {
      reason: input.reason,
      calendarExclusionId: input.calendarExclusionId,
      registrationsCancelled: registrations.length,
      bookingsCancelled: bookings.length,
    }, input.at);
    statements.push(guardedSummary(this.db, guard, input.sessionId, mutationAuditCount));
    return {
      hasParticipation,
      registrationsToCancel: registrations.length,
      bookingsToCancel: bookings.length,
      statements,
      guardAuditId: guard.id,
    };
  }

  private async registrations(sessionId: SessionId): Promise<ReservationRow[]> {
    const rows = (await this.db.prepare(`SELECT id,version FROM registrations WHERE session_id=? AND status IN ('SUBMITTED','CONFIRMED') ORDER BY id LIMIT ?`).bind(sessionId, MAX_ACTIVE_RESERVATIONS + 1).all<ReservationRow>()).results;
    if (rows.length > MAX_ACTIVE_RESERVATIONS) tooMany();
    return rows;
  }

  private async bookings(sessionId: SessionId): Promise<ReservationRow[]> {
    const rows = (await this.db.prepare(`SELECT id,version FROM bookings WHERE session_id=? AND status IN ('REQUESTED','CONFIRMED') ORDER BY id LIMIT ?`).bind(sessionId, MAX_ACTIVE_RESERVATIONS + 1).all<ReservationRow>()).results;
    if (rows.length > MAX_ACTIVE_RESERVATIONS) tooMany();
    return rows;
  }
}

function guardedSummary(db: D1Database, event: AuditEvent, sessionId: SessionId, mutationAuditCount: number): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE
      NOT EXISTS(SELECT 1 FROM session_participations WHERE session_id=?)
      AND NOT EXISTS(SELECT 1 FROM registrations WHERE session_id=? AND status IN ('SUBMITTED','CONFIRMED'))
      AND NOT EXISTS(SELECT 1 FROM bookings WHERE session_id=? AND status IN ('REQUESTED','CONFIRMED'))
      AND (SELECT count(*) FROM audit_events WHERE request_id=? AND (
        (action='participation.registration_cancelled' AND subject_type='registration' AND subject_id IN (SELECT id FROM registrations WHERE session_id=? AND status='CANCELLED'))
        OR (action='participation.booking_cancelled' AND subject_type='booking' AND subject_id IN (SELECT id FROM bookings WHERE session_id=? AND status='CANCELLED'))
      ))=?`).bind(
    event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,
    sessionId,sessionId,sessionId,event.requestId,sessionId,sessionId,mutationAuditCount,
  );
}

function tooMany(): never {
  throw new DomainError({ code: ErrorCode.DatedReservationConflict, message: "Calendar closure reservation reconciliation exceeds the bounded limit", category: "conflict", httpStatus: 409 });
}
