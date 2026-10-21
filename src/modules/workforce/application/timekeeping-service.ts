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
import { WorkforceEffectiveWorkWindowService, type EffectiveWorkProjection } from "./effective-work-window-service";
import { parseShiftCoverageSource, type ShiftAssignmentId, type StaffShiftAssignment } from "../domain/shift-operations";
import type { CenterTimeContextProvider, TimekeepingSession, TimekeepingSessionId } from "../domain/timekeeping";
import { CenterNetworkPresenceError, type CenterNetworkPresenceService } from "./center-network-presence-service";

export interface TimekeepingPolicyGate {
  decide(input: {
    action: "CHECK_IN" | "CHECK_OUT";
    userId: CanonicalId<"access_user">;
    staffMemberId: CanonicalId<"staff_member">;
    centerId: CenterId;
    now: string;
    workDate: string;
    currentSession: TimekeepingSession | null;
    assignment: StaffShiftAssignment | null;
    effectiveWork?: EffectiveWorkProjection | null;
    evidence?: Readonly<Record<string, unknown>>;
  }): Promise<{ allowed: boolean; reason?: string }>;
}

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

export class WorkforceTimekeepingService {
  constructor(
    private readonly db: D1Database,
    private readonly authorizer: WorkforceShiftAuthorizer,
    private readonly staff: ActiveStaffProvider,
    private readonly centerTime: CenterTimeContextProvider,
    private readonly policy: TimekeepingPolicyGate,
    private readonly clock: () => Date = () => new Date(),
    private readonly networkPresence?: CenterNetworkPresenceService,
    private readonly presence?: TimekeepingPresenceBridge,
  ) {}

  async checkInSelf(context: TimekeepingRequestContext, principal: AccessPrincipal, centerId: CenterId, assignmentId: ShiftAssignmentId, replay?: TimekeepingReplayEvidence, legacyTransportRetry = false, photoId: CanonicalId<"workforce_checkin_photo_evidence"> | null = null, photoRequired = false, verifyPhoto?: () => Promise<void>): Promise<TimekeepingSession> {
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
    if(photoRequired && !photoId) invalid("A fresh camera proof is required for Check-in");
    if(photoId && verifyPhoto) await verifyPhoto();
    const instant = this.clock();
    const now = instant.toISOString();
    const workDate = await this.resolveWorkDate(centerId, instant);
    const assignment = await this.requireEligibleAssignment(assignmentId, staffId, centerId, workDate);
    // Teaching coverage is derived later. A cancelled/missing Session cannot erase
    // the fact that an authorized StaffMember physically checked in.
    const effectiveWork = await new WorkforceEffectiveWorkWindowService(this.db).resolve(assignment.id);
    const evidence = await this.resolvePolicyEvidence(context, centerId, "CHECK_IN", now);
    await this.requirePolicy({ action: "CHECK_IN", userId: principal.userId, staffMemberId: staffId, centerId, now, workDate, currentSession: null, assignment, effectiveWork, ...(evidence ? { evidence } : {}) });
    const id = createCanonicalId<"timekeeping_session">(instant.valueOf());
    const event = createAuditEvent(context, "WORKFORCE_TIMEKEEPING_CHECKED_IN", "timekeeping_session", id, { staffMemberId: staffId, centerId, assignmentId: assignment.id, workDate, checkInAt: now }, { type: "user", id: principal.userId }, now);
    const presence = await this.presence?.planCheckIn(context, { sessionId: id, staffMemberId: staffId, centerId, occurredAt: now, committedAt: now }) ?? [];
    const receipt = replay ? [timekeepingReceipt(this.db, "workforce.timekeeping.check-in", replay, id, now)] : [];
    try {
      await new D1AtomicWriter(this.db).commit([
        prepareCheckInInsert(this.db, { id, staffId, centerId, assignmentId: assignment.id, workDate, now, timeBasis: assignment.timeBasis, photoId }),
        new AuditRepository(this.db).prepareAppend(event),
        ...presence,
        ...receipt,
      ]);
      // AFTER INSERT photo binding may count as an additional D1 change.
      // Read back the session rather than equating trigger-augmented changes to one.
      if (!(await this.findSession(id))) conflict("TimekeepingSession was not committed");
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
    const assignment = current.assignmentId ? await this.findAssignment(current.assignmentId) : null;
    const effectiveWork = assignment ? await new WorkforceEffectiveWorkWindowService(this.db).resolve(assignment.id) : null;
    const evidence = await this.resolvePolicyEvidence(context, current.centerId, "CHECK_OUT", now);
    await this.requirePolicy({ action: "CHECK_OUT", userId: principal.userId, staffMemberId: staffId, centerId: current.centerId, now, workDate: current.workDate, currentSession: current, assignment, effectiveWork, ...(evidence ? { evidence } : {}) });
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

  async listSelfSessions(principal: AccessPrincipal, input: { centerId: CenterId; startDate: string; endDate: string }): Promise<TimekeepingSession[]> {
    const staffId = requireStaff(principal);
    await this.requireSelf(principal, staffId, input.centerId, "staff.timekeeping.view_self");
    validateIsoDate(input.startDate, "startDate"); validateIsoDate(input.endDate, "endDate");
    if (input.endDate < input.startDate) invalid("endDate must be on or after startDate");
    const rows = await this.db.prepare(`SELECT * FROM workforce_timekeeping_sessions WHERE staff_member_id=? AND center_id=? AND work_date BETWEEN ? AND ? ORDER BY work_date DESC,check_in_at DESC,id DESC`).bind(staffId, input.centerId, input.startDate, input.endDate).all<SessionRow>();
    return rows.results.map(mapSession);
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

  private async resolvePolicyEvidence(context: TimekeepingRequestContext, centerId: CenterId, action: "CHECK_IN" | "CHECK_OUT", now: string): Promise<Readonly<Record<string, unknown>> | undefined> {
    const base = context.policyEvidence ? { ...context.policyEvidence } : {};
    delete base.centerNetwork;
    if (context.serverObservedIp && this.networkPresence) {
      try {
        base.centerNetwork = await this.networkPresence.verify({ centerId, action, serverObservedIp: context.serverObservedIp, now });
      } catch (cause) {
        if (!(cause instanceof CenterNetworkPresenceError)) throw cause;
      }
    }
    return Object.keys(base).length ? base : undefined;
  }

  private async requirePolicy(input: Parameters<TimekeepingPolicyGate["decide"]>[0]): Promise<void> {
    let decision: Awaited<ReturnType<TimekeepingPolicyGate["decide"]>>;
    try { decision = await this.policy.decide(input); } catch (cause) { policyUnavailable(cause); }
    if (!decision.allowed) policyDenied(decision.reason);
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
function prepareCheckInInsert(db: D1Database, input: { id: TimekeepingSessionId; staffId: CanonicalId<"staff_member">; centerId: CenterId; assignmentId: ShiftAssignmentId; workDate: string; now: string; timeBasis: "SHIFT_TEMPLATE" | "TEACHING_SESSIONS"; photoId: CanonicalId<"workforce_checkin_photo_evidence"> | null }): D1PreparedStatement {
  return db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at,checkin_photo_id) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?,?)`).bind(input.id,input.staffId,input.centerId,input.assignmentId,input.workDate,input.now,input.now,input.now,input.photoId);
}

function prepareConditionalAudit(db: D1Database, event: ReturnType<typeof createAuditEvent>, predicate: string, args: unknown[]): D1PreparedStatement { return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args); }
function requireStaff(principal: AccessPrincipal): CanonicalId<"staff_member"> { if (!principal.staffMemberId) forbidden("An active linked StaffMember is required"); return principal.staffMemberId; }
function mapWriteError(cause: unknown): never { const message = String(cause); if (message.includes("idx_workforce_timekeeping_one_open") || message.includes("UNIQUE constraint failed: workforce_timekeeping_sessions.staff_member_id")) conflict("StaffMember already has an open TimekeepingSession"); if (message.includes("WORKFORCE_TEACHING_TIMEKEEPING_RECONCILIATION_REQUIRED")) conflict("Shift has unresolved teaching Session changes; Manager reconciliation is required"); if (message.includes("WORKFORCE_TIMEKEEPING_ASSIGNMENT_INVALID")) assignmentInvalid(); if(message.includes("WORKFORCE_CHECKIN_PHOTO_INVALID")) conflict("Invalid or already used photo receipt"); throw cause; }
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingInvalidInput, message, category: "validation", httpStatus: 400 }); }
function conflict(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingConflict, message, category: "conflict", httpStatus: 409 }); }
function assignmentInvalid(): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingAssignmentInvalid, message: "Assignment must be active and match StaffMember, Center, and work date", category: "conflict", httpStatus: 409 }); }
function policyDenied(reason?: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingPolicyDenied, message: "Timekeeping action was denied by policy", category: "forbidden", httpStatus: 403, ...(reason ? { details: { reason } } : {}) }); }
function policyUnavailable(cause: unknown): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingPolicyUnavailable, message: "Timekeeping policy decision is unavailable", category: "infrastructure", httpStatus: 503, retryable: true, cause }); }
function timeUnavailable(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingCenterTimeUnavailable, message, category: "infrastructure", httpStatus: 503 }); }
function forbidden(message: string): never { throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message, category: "forbidden", httpStatus: 403 }); }
function notFound(message: string): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingOpenSessionNotFound, message, category: "not_found", httpStatus: 404 }); }

function timekeepingReceipt(db: D1Database, scope: string, replay: TimekeepingReplayEvidence, sessionId: TimekeepingSessionId, at: string): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,sessionId,JSON.stringify({sessionId}),at); }
function conditionalTimekeepingReceipt(db: D1Database, scope: string, replay: TimekeepingReplayEvidence, sessionId: TimekeepingSessionId, at: string, mutationId: CanonicalId<"workforce_mutation">): D1PreparedStatement { return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_timekeeping_sessions WHERE id=? AND status='CLOSED' AND close_mutation_id=?)`).bind(createCanonicalId(),scope,replay.idempotencyKeyHash,replay.requestFingerprint,sessionId,JSON.stringify({sessionId}),at,sessionId,mutationId); }
function validateReplay(replay: TimekeepingReplayEvidence): void { if (!/^[0-9a-f]{64}$/.test(replay.idempotencyKeyHash) || !/^[0-9a-f]{64}$/.test(replay.requestFingerprint)) invalid("Timekeeping replay evidence is invalid"); }
function replayConflict(): never { throw new DomainError({ code: ErrorCode.WorkforceTimekeepingConflict, message: "Timekeeping idempotency key conflicts with canonical history", category: "conflict", httpStatus: 409 }); }
