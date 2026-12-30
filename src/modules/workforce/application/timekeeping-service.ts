import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import type { CenterId } from "../../center/domain/center";
import { validateCenterTimeZone } from "../../center/domain/center";
import { validateIsoDate } from "../../operating-cycle/domain/operating-cycle";
import type { ActiveStaffProvider, WorkforceShiftAuthorizer } from "./shift-operations-service";
import { parseShiftCoverageSource, type ShiftAssignmentId, type StaffShiftAssignment } from "../domain/shift-operations";
import type { CenterTimeContextProvider, TimekeepingSession, TimekeepingSessionId } from "../domain/timekeeping";
import { projectEffectiveWorkWindow, type AssignmentTimingRow, type SessionTimingRow } from "./effective-work-window-service";

export interface TimekeepingRequestContext extends RequestContext {
  policyEvidence?: Readonly<Record<string, unknown>>;
  serverObservedIp?: string;
}

export interface TimekeepingReplayEvidence {
  idempotencyKeyHash: string;
  requestFingerprint: string;
}

export interface TimekeepingPresenceBridge {
  planCheckIn(context: RequestContext, input: {
    sessionId: TimekeepingSessionId;
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    occurredAt: string;
    committedAt: string;
  }): Promise<D1PreparedStatement[]>;
  planCheckOut(context: RequestContext, input: {
    sessionId: TimekeepingSessionId;
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    occurredAt: string;
    committedAt: string;
    closeMutationId: CanonicalId<"workforce_mutation">;
  }): Promise<D1PreparedStatement[]>;
}

interface SessionRow { id: string; staff_member_id: string; center_id: string; assignment_id: string | null; work_date: string; status: "OPEN" | "CLOSED"; check_in_at: string; check_out_at: string | null; close_mutation_id: string | null; created_at: string; updated_at: string }
interface AssignmentRow { id: string; staff_member_id: string; center_id: string; work_date: string; shift_template_id: string; time_basis: "SHIFT_TEMPLATE" | "TEACHING_SESSIONS"; coverage_mode:"FULL_SHIFT"|"CLASSROOM_TIME"|"CUSTOM_RANGE"; effective_start_local:string|null; effective_end_local:string|null; coverage_source_json:string|null; coverage_decided_by_user_id:string|null; coverage_decided_at:string|null; term_week_id: string | null; status: "ACTIVE" | "CANCELLED"; assigned_by_user_id: string; assigned_at: string; cancelled_by_user_id: string | null; cancelled_at: string | null; cancellation_reason: string | null; replaces_assignment_id: string | null; created_at: string; updated_at: string }

export interface TimekeepingAssignmentSummary {
  displayLabel: string;
  startLocalTime: string;
  endLocalTime: string;
  coverageMode: "FULL_SHIFT" | "CLASSROOM_TIME" | "CUSTOM_RANGE";
  roleLabels: string[];
}
export type TimekeepingPayableStatus =
  | "READY"
  | "OPEN"
  | "PENDING_RECONCILIATION"
  | "UNSCHEDULED"
  | "OUTSIDE_SHIFT_WINDOW";
export interface TimekeepingPayrollSummary {
  status: TimekeepingPayableStatus;
  payableStartAt: string | null;
  payableEndAt: string | null;
  payableMinutes: number | null;
  adjustmentNote: string | null;
}
export interface SelfTimekeepingHistoryRow extends TimekeepingSession {
  effective: { checkInAt:string; checkOutAt:string|null; durationSeconds:number|null };
  corrected:boolean;
  assignmentSummary: TimekeepingAssignmentSummary | null;
  payroll: TimekeepingPayrollSummary;
}
interface HistoryRow extends SessionRow {
  correction_id:string|null;
  corrected_check_in_at:string|null;
  corrected_check_out_at:string|null;
}
interface HistoryAssignmentRow extends AssignmentTimingRow {
  status: "ACTIVE" | "CANCELLED";
  display_label: string;
}
interface HistoryRoleRow { shift_assignment_id: string; role_type: string }
interface HistorySessionTimingRow extends SessionTimingRow { assignment_id: string }

export class WorkforceTimekeepingService {
  constructor(
    private readonly db: D1Database,
    private readonly authorizer: WorkforceShiftAuthorizer,
    private readonly staff: ActiveStaffProvider,
    private readonly centerTime: CenterTimeContextProvider,
    private readonly clock: () => Date = () => new Date(),
    private readonly presence?: TimekeepingPresenceBridge,
  ) {}

  async checkInSelf(context: TimekeepingRequestContext, principal: AccessPrincipal, centerId: CenterId, assignmentId: ShiftAssignmentId, replay?: TimekeepingReplayEvidence, legacyTransportRetry = false): Promise<TimekeepingSession> {
    const staffId = requireStaff(principal);
    if (replay) {
      validateReplay(replay);
      const prior = await this.replaySession("workforce.timekeeping.check-in", replay, staffId);
      if (prior) {
        if (prior.centerId !== centerId || prior.assignmentId !== assignmentId) replayConflict();
        await this.requireSelf(principal, staffId, prior.centerId, "staff.timekeeping.record_self");
        return prior;
      }
    } else if (legacyTransportRetry) {
      const current = await this.findOpenSession(staffId);
      if (current) {
        if (current.centerId !== centerId || current.assignmentId !== assignmentId) conflict("StaffMember already has an open TimekeepingSession");
        await this.requireSelf(principal, staffId, current.centerId, "staff.timekeeping.record_self");
        return current;
      }
    }
    await this.requireSelf(principal, staffId, centerId, "staff.timekeeping.record_self");
    const instant = this.clock();
    const now = instant.toISOString();
    const workDate = await this.resolveWorkDate(centerId, instant);
    const assignment = await this.requireEligibleAssignment(assignmentId, staffId, centerId, workDate);
    const id = createCanonicalId<"timekeeping_session">(instant.valueOf());
    const event = createAuditEvent(context, "WORKFORCE_TIMEKEEPING_CHECKED_IN", "timekeeping_session", id, { staffMemberId: staffId, centerId, assignmentId: assignment.id, workDate, checkInAt: now }, { type: "user", id: principal.userId }, now);
    const presence = await this.presence?.planCheckIn(context, { sessionId: id, staffMemberId: staffId, centerId, occurredAt: now, committedAt: now }) ?? [];
    const receipt = replay ? [timekeepingReceipt(this.db, "workforce.timekeeping.check-in", replay, id, now)] : [];
    try {
      const results = await new D1AtomicWriter(this.db).commit([
        prepareCheckInInsert(this.db, { id, staffId, centerId, assignmentId: assignment.id, workDate, now, timeBasis: assignment.timeBasis }),
        new AuditRepository(this.db).prepareAppend(event),
        ...presence,
        ...receipt,
      ]);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("Shift has no active teaching window; Manager reconciliation is required");
    } catch (cause) {
      if (replay) { const raced = await this.replaySession("workforce.timekeeping.check-in", replay, staffId); if (raced) return raced; }
      mapWriteError(cause);
    }
    return (await this.findSession(id))!;
  }

  async checkOutSelf(context: TimekeepingRequestContext, principal: AccessPrincipal, replay?: TimekeepingReplayEvidence, legacyTransportRetry = false, expectedSessionId?: TimekeepingSessionId): Promise<TimekeepingSession> {
    const staffId = requireStaff(principal);
    if (replay) {
      validateReplay(replay);
      const prior = await this.replaySession("workforce.timekeeping.check-out", replay, staffId);
      if (prior) { await this.requireSelf(principal, staffId, prior.centerId, "staff.timekeeping.record_self"); return prior; }
    }
    await this.requireActiveStaff(staffId);
    const current = await this.findOpenSession(staffId);
    if (!current) {
      if (!replay && legacyTransportRetry) {
        const latest = await this.findLatestSession(staffId);
        if (latest?.status === "CLOSED") {
          await this.requireSelf(principal, staffId, latest.centerId, "staff.timekeeping.record_self");
          return latest;
        }
      }
      notFound("No open TimekeepingSession exists for this StaffMember");
    }
    await this.requireSelf(principal, staffId, current.centerId, "staff.timekeeping.record_self");
    if (expectedSessionId !== undefined && current.id !== expectedSessionId) conflict("Open TimekeepingSession does not match expected session");
    const now = this.clock().toISOString();
    if (now <= current.checkInAt) invalid("check-out instant must be strictly after check-in instant");
    const mutationId = createCanonicalId<"workforce_mutation">();
    const event = createAuditEvent(context, "WORKFORCE_TIMEKEEPING_CHECKED_OUT", "timekeeping_session", current.id, { staffMemberId: staffId, centerId: current.centerId, assignmentId: current.assignmentId, workDate: current.workDate, checkInAt: current.checkInAt, checkOutAt: now }, { type: "user", id: principal.userId }, now);
    const presence = await this.presence?.planCheckOut(context, { sessionId: current.id, staffMemberId: staffId, centerId: current.centerId, occurredAt: now, committedAt: now, closeMutationId: mutationId }) ?? [];
    const receipt = replay ? [conditionalTimekeepingReceipt(this.db, "workforce.timekeeping.check-out", replay, current.id, now, mutationId)] : [];
    try {
      const results = await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=? AND staff_member_id=? AND status='OPEN' AND check_out_at IS NULL`).bind(now, mutationId, now, current.id, staffId),
        prepareConditionalAudit(this.db, event, `EXISTS(SELECT 1 FROM workforce_timekeeping_sessions WHERE id=? AND status='CLOSED' AND close_mutation_id=?)`, [current.id, mutationId]),
        ...presence,
        ...receipt,
      ]);
      if (Number(results[0]?.meta.changes ?? 0) !== 1) conflict("TimekeepingSession was already closed by another request");
    } catch (cause) {
      if (replay) { const raced = await this.replaySession("workforce.timekeeping.check-out", replay, staffId); if (raced) return raced; }
      throw cause;
    }
    return (await this.findSession(current.id))!;
  }

  async getCurrentSelfSession(principal: AccessPrincipal, centerHint?: CenterId): Promise<TimekeepingSession | null> {
    const staffId = requireStaff(principal);
    const current = await this.findOpenSession(staffId);
    await this.requireSelf(principal, staffId, current?.centerId ?? centerHint, "staff.timekeeping.view_self");
    return current;
  }

  async selfTimeReview(principal:AccessPrincipal,centerId:CenterId,sessionId:TimekeepingSessionId,reason?:string){
    const staffId=requireStaff(principal);
    await this.requireSelf(principal,staffId,centerId,"staff.timekeeping.view_self");
    const session=await this.db.prepare("SELECT status FROM workforce_timekeeping_sessions WHERE id=? AND center_id=? AND staff_member_id=?")
      .bind(sessionId,centerId,staffId).first<{status:string}>();
    if(!session)forbidden("Session outside staff scope");
    if(reason!==undefined){
      await this.requireSelf(principal,staffId,centerId,"staff.timekeeping.record_self");
      if(session.status!=="CLOSED")conflict("Select a closed session");
      const text=reason.trim();
      if(text.length<3||text.length>500)invalid("Review requires 3 to 500 characters");
      await this.db.prepare(`INSERT INTO workforce_time_review_requests(id,session_id,requested_by,reason,created_at)
        SELECT ?,id,?,?,? FROM workforce_timekeeping_sessions WHERE id=? AND center_id=? AND staff_member_id=? AND status='CLOSED'
        ON CONFLICT(session_id,requested_by,reason) DO NOTHING`)
        .bind(createCanonicalId<"workforce_mutation">(),principal.userId,text,this.clock().toISOString(),sessionId,centerId,staffId).run();
    }
    const rows=await this.db.prepare(`SELECT r.id,r.reason,r.created_at AS createdAt FROM workforce_time_review_requests r
      JOIN workforce_timekeeping_sessions s ON s.id=r.session_id
      WHERE s.id=? AND s.center_id=? AND s.staff_member_id=? AND r.requested_by=?
      ORDER BY r.created_at DESC,r.id DESC LIMIT 20`).bind(sessionId,centerId,staffId,principal.userId).all<{id:string;reason:string;createdAt:string}>();
    return rows.results;
  }

  async listSelfSessions(principal: AccessPrincipal, input: { centerId: CenterId; startDate: string; endDate: string }): Promise<SelfTimekeepingHistoryRow[]> {
    const staffId = requireStaff(principal);
    await this.requireSelf(principal, staffId, input.centerId, "staff.timekeeping.view_self");
    validateIsoDate(input.startDate, "startDate"); validateIsoDate(input.endDate, "endDate");
    if (input.endDate < input.startDate) invalid("endDate must be on or after startDate");
    const rows = await this.db.prepare(`SELECT s.*, c.id correction_id,c.corrected_check_in_at,c.corrected_check_out_at
      FROM workforce_timekeeping_sessions s LEFT JOIN workforce_timekeeping_corrections c ON c.timekeeping_session_id=s.id
      AND NOT EXISTS(SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id)
      WHERE s.staff_member_id=? AND s.center_id=? AND s.work_date BETWEEN ? AND ?
      ORDER BY s.work_date DESC,s.check_in_at DESC,s.id DESC`).bind(staffId, input.centerId, input.startDate, input.endDate).all<HistoryRow>();
    const assignmentIds = [...new Set(rows.results.map(r => r.assignment_id).filter((id): id is string => typeof id === "string" && id.length > 0))];
    const center = await this.centerTime.getCenterTimeContext(input.centerId);
    const timeZone = center?.timeZone ?? "";
    const assignmentMap = new Map<string, HistoryAssignmentRow>();
    const roleMap = new Map<string, string[]>();
    const sessionTimingMap = new Map<string, SessionTimingRow[]>();
    if (assignmentIds.length > 0) {
      const placeholders = assignmentIds.map(() => "?").join(",");
      const [assignmentRows, roleRows, timingRows] = await Promise.all([
        this.db.prepare(`SELECT a.id,a.work_date,a.shift_template_id,a.time_basis,a.coverage_mode,a.effective_start_local,a.effective_end_local,a.coverage_source_json,a.status,t.display_label,t.start_local_time,t.end_local_time
          FROM workforce_shift_assignments a JOIN workforce_shift_templates t ON t.id=a.shift_template_id
          WHERE a.staff_member_id=? AND a.center_id=? AND a.id IN (${placeholders})`)
          .bind(staffId, input.centerId, ...assignmentIds).all<HistoryAssignmentRow>(),
        this.db.prepare(`SELECT shift_assignment_id,role_type FROM workforce_shift_role_assignments
          WHERE status='ACTIVE' AND shift_assignment_id IN (${placeholders})`)
          .bind(...assignmentIds).all<HistoryRoleRow>(),
        this.db.prepare(`SELECT r.shift_assignment_id assignment_id,s.id,s.scheduled_starts_local,s.scheduled_ends_local,s.status
          FROM workforce_shift_role_assignments r JOIN sessions s ON s.id=r.target_id
          WHERE r.status='ACTIVE' AND r.role_type='TEACHER' AND r.shift_assignment_id IN (${placeholders})
          ORDER BY s.scheduled_starts_local,s.scheduled_ends_local,s.id`)
          .bind(...assignmentIds).all<HistorySessionTimingRow>(),
      ]);
      for (const a of assignmentRows.results) assignmentMap.set(a.id, a);
      for (const r of roleRows.results) {
        const list = roleMap.get(r.shift_assignment_id) ?? [];
        list.push(r.role_type);
        roleMap.set(r.shift_assignment_id, list);
      }
      for (const s of timingRows.results) {
        const list = sessionTimingMap.get(s.assignment_id) ?? [];
        list.push(s);
        sessionTimingMap.set(s.assignment_id, list);
      }
    }
    return rows.results.map(row => {
      const checkInAt = row.corrected_check_in_at ?? row.check_in_at;
      const checkOutAt = row.corrected_check_out_at ?? row.check_out_at;
      const elapsed = checkOutAt === null ? NaN : Date.parse(checkOutAt) - Date.parse(checkInAt);
      const assignment = row.assignment_id ? assignmentMap.get(row.assignment_id) : undefined;
      const assignmentSummary = assignment ? buildAssignmentSummary(assignment, roleMap.get(assignment.id) ?? []) : null;
      const payroll = computeSessionPayrollSummary({
        row,
        checkInAt,
        checkOutAt,
        timeZone,
        assignment,
        sessions: assignment ? (sessionTimingMap.get(assignment.id) ?? []) : [],
      });
      return {
        ...mapSession(row),
        corrected: row.correction_id !== null,
        effective: { checkInAt, checkOutAt, durationSeconds: row.status === "CLOSED" && Number.isFinite(elapsed) && elapsed > 0 ? elapsed / 1000 : null },
        assignmentSummary,
        payroll,
      };
    });
  }

  private async requireSelf(principal: AccessPrincipal, staffId: CanonicalId<"staff_member">, centerId: CenterId | undefined, permission: string): Promise<void> {
    const proof = await this.staff.getAccessProof(staffId);
    if (!proof.active) forbidden("An active linked StaffMember is required");
    const resource: AccessResourceContext = { ...(centerId ? { centerId } : {}), targetStaffMemberId: staffId };
    await this.authorizer.authorizeSurface(principal, "TOS", resource, proof);
    await this.authorizer.authorize(principal, permission, resource);
  }

  private async requireActiveStaff(staffId: CanonicalId<"staff_member">): Promise<void> {
    if (!(await this.staff.getAccessProof(staffId)).active) forbidden("An active linked StaffMember is required");
  }

  private async resolveWorkDate(centerId: CenterId, instant: Date): Promise<string> {
    const center = await this.centerTime.getCenterTimeContext(centerId);
    if (!center) timeUnavailable("Center timezone is unavailable");
    if (!center.active) conflict("Center is inactive");
    const timeZone = validateCenterTimeZone(center.timeZone);
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
    const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (!value.year || !value.month || !value.day) timeUnavailable("Center-local date could not be resolved");
    return `${value.year}-${value.month}-${value.day}`;
  }

  private async requireEligibleAssignment(id: ShiftAssignmentId, staffId: CanonicalId<"staff_member">, centerId: CenterId, workDate: string): Promise<StaffShiftAssignment> {
    const assignment = await this.findAssignment(id);
    if (!assignment || assignment.status !== "ACTIVE" || assignment.staffMemberId !== staffId || assignment.centerId !== centerId || assignment.workDate !== workDate) assignmentInvalid();
    return assignment;
  }

  private async replaySession(scope: string, replay: TimekeepingReplayEvidence, staffId: CanonicalId<"staff_member">): Promise<TimekeepingSession | null> {
    const row = await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope, replay.idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>();
    if (!row) return null;
    if (row.request_fingerprint !== replay.requestFingerprint) replayConflict();
    let result: { sessionId?: unknown };
    try { result = JSON.parse(row.result_json) as { sessionId?: unknown }; } catch { replayConflict(); }
    if (typeof result.sessionId !== "string") replayConflict();
    const session = await this.findSession(parseCanonicalId<"timekeeping_session">(result.sessionId));
    if (!session || session.staffMemberId !== staffId) replayConflict();
    return session;
  }

  private async findOpenSession(staffId: CanonicalId<"staff_member">): Promise<TimekeepingSession | null> { const row = await this.db.prepare(`SELECT * FROM workforce_timekeeping_sessions WHERE staff_member_id=? AND status='OPEN'`).bind(staffId).first<SessionRow>(); return row ? mapSession(row) : null; }
  private async findLatestSession(staffId: CanonicalId<"staff_member">): Promise<TimekeepingSession | null> { const row = await this.db.prepare(`SELECT * FROM workforce_timekeeping_sessions WHERE staff_member_id=? ORDER BY rowid DESC LIMIT 1`).bind(staffId).first<SessionRow>(); return row ? mapSession(row) : null; }
  private async findSession(id: TimekeepingSessionId): Promise<TimekeepingSession | null> { const row = await this.db.prepare(`SELECT * FROM workforce_timekeeping_sessions WHERE id=?`).bind(id).first<SessionRow>(); return row ? mapSession(row) : null; }
  private async findAssignment(id: ShiftAssignmentId): Promise<StaffShiftAssignment | null> { const row = await this.db.prepare(`SELECT * FROM workforce_shift_assignments WHERE id=?`).bind(id).first<AssignmentRow>(); return row ? mapAssignment(row) : null; }
}

function mapSession(row: SessionRow): TimekeepingSession { return { id: parseCanonicalId<"timekeeping_session">(row.id), staffMemberId: parseCanonicalId<"staff_member">(row.staff_member_id), centerId: parseCanonicalId<"center">(row.center_id), assignmentId: row.assignment_id ? parseCanonicalId<"shift_assignment">(row.assignment_id) : null, workDate: row.work_date, status: row.status, checkInAt: row.check_in_at, checkOutAt: row.check_out_at, createdAt: row.created_at, updatedAt: row.updated_at }; }
function mapAssignment(row: AssignmentRow): StaffShiftAssignment { return { id: parseCanonicalId<"shift_assignment">(row.id), staffMemberId: parseCanonicalId<"staff_member">(row.staff_member_id), centerId: parseCanonicalId<"center">(row.center_id), workDate: row.work_date, shiftTemplateId: parseCanonicalId<"shift_template">(row.shift_template_id), timeBasis: row.time_basis ?? "SHIFT_TEMPLATE", coverageMode: row.coverage_mode ?? (row.time_basis === "TEACHING_SESSIONS" ? "CLASSROOM_TIME" : "FULL_SHIFT"), effectiveStartLocal: row.effective_start_local ?? null, effectiveEndLocal: row.effective_end_local ?? null, coverageSource: parseShiftCoverageSource(row.coverage_source_json), coverageDecidedByUserId: row.coverage_decided_by_user_id ? parseCanonicalId<"access_user">(row.coverage_decided_by_user_id) : null, coverageDecidedAt: row.coverage_decided_at ?? null, termWeekId: row.term_week_id ? parseCanonicalId<"term-week">(row.term_week_id) : null, status: row.status, assignedByUserId: parseCanonicalId<"access_user">(row.assigned_by_user_id), assignedAt: row.assigned_at, cancelledByUserId: row.cancelled_by_user_id ? parseCanonicalId<"access_user">(row.cancelled_by_user_id) : null, cancelledAt: row.cancelled_at, cancellationReason: row.cancellation_reason, replacesAssignmentId: row.replaces_assignment_id ? parseCanonicalId<"shift_assignment">(row.replaces_assignment_id) : null, createdAt: row.created_at, updatedAt: row.updated_at }; }
function prepareCheckInInsert(db: D1Database, input: { id: TimekeepingSessionId; staffId: CanonicalId<"staff_member">; centerId: CenterId; assignmentId: ShiftAssignmentId; workDate: string; now: string; timeBasis: "SHIFT_TEMPLATE" | "TEACHING_SESSIONS" }): D1PreparedStatement {
  return db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)`).bind(input.id,input.staffId,input.centerId,input.assignmentId,input.workDate,input.now,input.now,input.now);
}

function prepareConditionalAudit(db: D1Database, event: ReturnType<typeof createAuditEvent>, predicate: string, args: unknown[]): D1PreparedStatement { return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args); }
function requireStaff(principal: AccessPrincipal): CanonicalId<"staff_member"> { if (!principal.staffMemberId) forbidden("An active linked StaffMember is required"); return principal.staffMemberId; }
function mapWriteError(cause: unknown): never { const message = String(cause); if (message.includes("idx_workforce_timekeeping_one_open") || message.includes("UNIQUE constraint failed: workforce_timekeeping_sessions.staff_member_id")) conflict("StaffMember already has an open TimekeepingSession"); if (message.includes("WORKFORCE_TEACHING_TIMEKEEPING_RECONCILIATION_REQUIRED")) conflict("Shift has unresolved teaching Session changes; Manager reconciliation is required"); if (message.includes("WORKFORCE_TIMEKEEPING_ASSIGNMENT_INVALID")) assignmentInvalid(); throw cause; }
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingInvalidInput, message, category: "validation", httpStatus: 400 }); }
function conflict(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingConflict, message, category: "conflict", httpStatus: 409 }); }
function assignmentInvalid(): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingAssignmentInvalid, message: "Assignment must be active and match StaffMember, Center, and work date", category: "conflict", httpStatus: 409 }); }
function timeUnavailable(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingCenterTimeUnavailable, message, category: "infrastructure", httpStatus: 503 }); }
function forbidden(message: string): never { throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message, category: "forbidden", httpStatus: 403 }); }
function notFound(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingOpenSessionNotFound, message, category: "not_found", httpStatus: 404 }); }

function timekeepingReceipt(db: D1Database, scope: string, replay: TimekeepingReplayEvidence, sessionId: TimekeepingSessionId, at: string): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,sessionId,JSON.stringify({sessionId}),at); }
function conditionalTimekeepingReceipt(db: D1Database, scope: string, replay: TimekeepingReplayEvidence, sessionId: TimekeepingSessionId, at: string, mutationId: CanonicalId<"workforce_mutation">): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_timekeeping_sessions WHERE id=? AND status='CLOSED' AND close_mutation_id=?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,sessionId,JSON.stringify({sessionId}),at,sessionId,mutationId); }
function validateReplay(replay: TimekeepingReplayEvidence): void { if (!/^[0-9a-f]{64}$/.test(replay.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(replay.requestFingerprint)) invalid("Timekeeping replay evidence is invalid"); }
function replayConflict(): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingConflict, message: "Timekeeping idempotency key conflicts with canonical history", category: "conflict", httpStatus: 409 }); }

const SHIFT_ROLE_LABELS_VI: Record<string, string> = {
  FRONT_DESK: "Tiếp tân",
  TEACHER: "Giáo viên",
  TEACHING_ASSISTANT: "Trợ giảng",
  SHIFT_LEADER: "Trưởng ca",
};
const QUARTER_MS = 15 * 60_000;
const VN_CLOCK_FMT = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Ho_Chi_Minh" });

function shortLocalClock(value: string | null | undefined): string {
  if (!value) return "";
  const match = value.match(/(?:T|^)(\d{2}:\d{2})(?::\d{2})?/);
  return match?.[1] ?? value;
}

function fmtVnClock(ms: number): string {
  const parts = VN_CLOCK_FMT.formatToParts(new Date(ms));
  const h = parts.find(p => p.type === "hour")?.value ?? "00";
  const m = parts.find(p => p.type === "minute")?.value ?? "00";
  return `${h === "24" ? "00" : h}:${m}`;
}

function toVietnamLocalMs(value: string, workDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value) || value.slice(0, 10) !== workDate) return null;
  const stamp = value.length === 16 ? value + ":00" : value;
  const epoch = Date.parse(stamp + "+07:00");
  if (!Number.isFinite(epoch)) return null;
  const roundTrip = new Date(epoch + 7 * 60 * 60_000).toISOString().slice(0, 19);
  return roundTrip === stamp ? epoch : null;
}

function buildAssignmentSummary(assignment: HistoryAssignmentRow, roleTypes: readonly string[]): TimekeepingAssignmentSummary {
  const roles = [...new Set(roleTypes.map(r => SHIFT_ROLE_LABELS_VI[r] ?? "").filter(Boolean))];
  return {
    displayLabel: assignment.display_label,
    startLocalTime: shortLocalClock(assignment.effective_start_local ?? assignment.start_local_time),
    endLocalTime: shortLocalClock(assignment.effective_end_local ?? assignment.end_local_time),
    coverageMode: assignment.coverage_mode ?? (assignment.time_basis === "TEACHING_SESSIONS" ? "CLASSROOM_TIME" : "FULL_SHIFT"),
    roleLabels: roles,
  };
}

function computeSessionPayrollSummary(input: {
  row: HistoryRow;
  checkInAt: string;
  checkOutAt: string | null;
  timeZone: string;
  assignment: HistoryAssignmentRow | undefined;
  sessions: readonly SessionTimingRow[];
}): TimekeepingPayrollSummary {
  const empty = (status: TimekeepingPayableStatus, adjustmentNote: string | null = null): TimekeepingPayrollSummary => ({
    status, payableStartAt: null, payableEndAt: null, payableMinutes: null, adjustmentNote,
  });
  if (input.row.status === "OPEN" || !input.checkOutAt) return empty("OPEN");
  if (!input.row.assignment_id) return empty("UNSCHEDULED", "Phiên chấm công ngoài lịch phân công, chờ quản lý đối soát.");
  if (!input.assignment || input.assignment.status !== "ACTIVE") return empty("PENDING_RECONCILIATION", "Ca phân công đã thay đổi hoặc cần đối soát.");
  if (!["Asia/Ho_Chi_Minh", "Asia/Saigon"].includes(input.timeZone)) return empty("PENDING_RECONCILIATION");
  const checkInMs = Date.parse(input.checkInAt);
  const checkOutMs = Date.parse(input.checkOutAt);
  if (!Number.isFinite(checkInMs) || !Number.isFinite(checkOutMs) || checkOutMs <= checkInMs) return empty("PENDING_RECONCILIATION");
  const projection = projectEffectiveWorkWindow(input.assignment.id as ShiftAssignmentId, input.assignment, input.sessions);
  if (projection.reconciliationRequired || !projection.windows.length) return empty("PENDING_RECONCILIATION", "Ca có thay đổi lịch dạy, chờ quản lý đối soát.");
  const refs: Array<{ start: number; end: number }> = [];
  for (const w of projection.windows) {
    const start = toVietnamLocalMs(w.startsLocal, input.row.work_date);
    const end = toVietnamLocalMs(w.endsLocal, input.row.work_date);
    if (start === null || end === null || end <= start) return empty("PENDING_RECONCILIATION");
    refs.push({ start, end });
  }
  const windows = input.assignment.coverage_mode === "CLASSROOM_TIME"
    ? [{ start: Math.min(...refs.map(x => x.start)), end: Math.max(...refs.map(x => x.end)) }]
    : refs;
  const intervals: Array<{ start: number; end: number }> = [];
  for (const ref of windows) {
    const actualIn = Math.max(checkInMs, ref.start);
    const actualOut = Math.min(checkOutMs, ref.end);
    if (actualOut <= actualIn) continue;
    // Match daily-salary.ts: late start rounds UP, early departure rounds DOWN relative to shift boundaries.
    const start = ref.start + Math.ceil((actualIn - ref.start) / QUARTER_MS) * QUARTER_MS;
    const end = ref.end - Math.ceil((ref.end - actualOut) / QUARTER_MS) * QUARTER_MS;
    if (end > start) intervals.push({ start, end });
  }
  if (!intervals.length) return empty("OUTSIDE_SHIFT_WINDOW", "Giờ chấm công không nằm trong khung ca phân công.");
  intervals.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const item of intervals) {
    const prev = merged.at(-1);
    if (prev && item.start <= prev.end) prev.end = Math.max(prev.end, item.end);
    else merged.push({ ...item });
  }
  const payableStart = merged[0]!.start;
  const payableEnd = merged[merged.length - 1]!.end;
  const payableMinutes = merged.reduce((sum, x) => sum + (x.end - x.start) / 60_000, 0);
  if (!Number.isSafeInteger(payableMinutes) || payableMinutes <= 0) return empty("PENDING_RECONCILIATION");
  const notes: string[] = [];
  const startDiffMin = Math.round((payableStart - checkInMs) / 60_000);
  const endDiffMin = Math.round((checkOutMs - payableEnd) / 60_000);
  const refStart = Math.min(...windows.map(w => w.start));
  const refEnd = Math.max(...windows.map(w => w.end));
  if (checkInMs > refStart + 59_000 && startDiffMin > 0) {
    notes.push(`Vào trễ ${Math.round((checkInMs - refStart) / 60_000)}p → tính từ ${fmtVnClock(payableStart)}`);
  } else if (checkInMs < refStart - 59_000 && startDiffMin > 0) {
    notes.push(`Vào sớm ${Math.round((refStart - checkInMs) / 60_000)}p → tính từ ${fmtVnClock(payableStart)}`);
  }
  if (checkOutMs < refEnd - 59_000 && endDiffMin > 0) {
    notes.push(`Ra sớm ${Math.round((refEnd - checkOutMs) / 60_000)}p → tính đến ${fmtVnClock(payableEnd)}`);
  } else if (checkOutMs > refEnd + 59_000 && endDiffMin > 0) {
    notes.push(`Ra trễ ${Math.round((checkOutMs - refEnd) / 60_000)}p → tính đến ${fmtVnClock(payableEnd)}`);
  }
  return {
    status: "READY",
    payableStartAt: new Date(payableStart).toISOString(),
    payableEndAt: new Date(payableEnd).toISOString(),
    payableMinutes,
    adjustmentNote: notes.length ? notes.join(" · ") : null,
  };
}
