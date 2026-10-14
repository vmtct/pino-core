import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { CalendarClosureOpenStudioPlanner } from "../../open-studio/application/calendar-closure-open-studio-planner";
import { CalendarClosureParticipationPlanner } from "../../participation/application/calendar-closure-participation-planner";
import type { SessionId } from "../domain/session";
import {
  calendarText,
  validateExclusionRange,
  type CalendarExclusion,
  type CalendarExclusionId,
  type CalendarExclusionReason,
  type CalendarExclusionScope,
  type CalendarExclusionStatus,
} from "../domain/calendar-exclusion";
import {
  conditionalDeliveryAudit,
  deliveryAudit,
  deliveryNotFound,
  deliveryStale,
  mapDeliveryError,
} from "./delivery-support";

const PUBLISH_SCOPE = "delivery.calendar_exclusion.publish";

interface ExclusionRow {
  id: string;
  center_id: string;
  scope_type: CalendarExclusionScope["type"];
  path_program_id: string | null;
  running_class_id: string | null;
  starts_on_local_date: string;
  ends_before_local_date: string;
  reason: CalendarExclusionReason;
  reason_detail: string | null;
  status: CalendarExclusionStatus;
  version: number;
  created_by_user_id: string;
  created_at: string;
  archived_by_user_id: string | null;
  archived_at: string | null;
  archive_reason: string | null;
}
interface SessionRow {
  id: string;
  running_class_id: string | null;
}
interface ReceiptRow {
  request_fingerprint: string;
  result_json: string;
}

export interface CalendarExclusionInput {
  centerId: CanonicalId<"center">;
  scope: CalendarExclusionScope;
  startsOnLocalDate: string;
  endsBeforeLocalDate: string;
  reason: CalendarExclusionReason;
  reasonDetail?: string | null;
  createdByUserId: CanonicalId<"access_user">;
}
export interface CalendarExclusionArchiveInput {
  expectedVersion: number;
  archivedByUserId: CanonicalId<"access_user">;
  archiveReason?: string | null;
}
export interface CalendarExclusionReplayEvidence {
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
export interface CalendarExclusionImpact {
  affectedRunningClasses: number;
  futureScheduledSessions: number;
  sessionsWithParticipation: number;
  consumedOpenStudioSessions: number;
  registrationsToCancel: number;
  bookingsToCancel: number;
  openStudioClaimsToRelease: number;
  openStudioListingsToCancel: number;
  sessionsToCancel: number;
}
export interface CalendarExclusionPublishResult {
  exclusion: CalendarExclusion;
  impact: CalendarExclusionImpact;
}

export class CalendarExclusionService {
  constructor(
    private readonly db: D1Database,
    private readonly clock: () => Date = () => new Date(),
    private readonly participationClosures = new CalendarClosureParticipationPlanner(db),
    private readonly openStudioClosures = new CalendarClosureOpenStudioPlanner(db),
  ) {}

  async list(input: { centerId?: CanonicalId<"center">; status?: CalendarExclusionStatus } = {}): Promise<CalendarExclusion[]> {
    const clauses: string[] = [];
    const values: unknown[] = [];
    if (input.centerId) { clauses.push("center_id=?"); values.push(input.centerId); }
    if (input.status) { clauses.push("status=?"); values.push(input.status); }
    const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
    const rows = await this.db.prepare(`SELECT * FROM calendar_exclusions${where} ORDER BY starts_on_local_date DESC,created_at DESC,id DESC LIMIT 500`).bind(...values).all<ExclusionRow>();
    return rows.results.map(map);
  }

  async preview(input: Omit<CalendarExclusionInput, "createdByUserId" | "reason" | "reasonDetail">, effectiveAt = this.clock().toISOString()): Promise<CalendarExclusionImpact> {
    const normalized = normalizeRange(input);
    return this.inspectImpact(normalized, effectiveAt);
  }

  async publish(context: RequestContext, input: CalendarExclusionInput & CalendarExclusionReplayEvidence): Promise<CalendarExclusionPublishResult> {
    validateHash(input.idempotencyKeyHash);
    validateHash(input.requestFingerprint);
    const replay = await this.publishReplay(input.idempotencyKeyHash, input.requestFingerprint);
    if (replay) return replay;

    const value = normalize(input);
    const id = createCanonicalId<"calendar_exclusion">(this.clock().valueOf());
    const at = this.clock().toISOString();
    const plan = await this.reconciliationPlan(value, at);
    if (plan.protectedSessionIds.length) {
      throw new DomainError({
        code: ErrorCode.SessionInvalidState,
        message: "Calendar closure requires explicit reconciliation for Sessions with participation or consumed Open Studio truth",
        category: "conflict",
        httpStatus: 409,
        details: { sessionIds: plan.protectedSessionIds },
      });
    }

    const impact = plan.impact;
    const statements: D1PreparedStatement[] = [
      insert(this.db, id, value, at),
      new AuditRepository(this.db).prepareAppend(deliveryAudit(context, "delivery.calendar_exclusion_published", "calendar_exclusion", id, {
        centerId: value.centerId,
        scopeType: value.scope.type,
        startsOnLocalDate: value.startsOnLocalDate,
        endsBeforeLocalDate: value.endsBeforeLocalDate,
        reason: value.reason,
        impact,
      }, at)),
    ];

    const cancellationReason = `CALENDAR_EXCLUSION:${id}:${value.reason}`;
    let reconciliationGuardCount = 0;
    for (const sessionId of plan.targets) {
      const openStudio = await this.openStudioClosures.plan(context, {
        sessionId,
        actorUserId: input.createdByUserId,
        at,
        reason: "CENTER_CALENDAR_CLOSURE",
        calendarExclusionId: id,
      });
      const participation = await this.participationClosures.plan(context, {
        sessionId,
        actorUserId: input.createdByUserId,
        at,
        reason: "CENTER_CALENDAR_CLOSURE",
        calendarExclusionId: id,
      });
      if (participation.hasParticipation || openStudio.consumedOpenStudio) {
        throw new DomainError({ code: ErrorCode.SessionInvalidState, message: "Calendar closure target acquired protected operational truth", category: "conflict", httpStatus: 409 });
      }
      statements.push(...openStudio.statements, ...participation.statements);
      reconciliationGuardCount += 2;
      statements.push(
        this.db.prepare(`UPDATE sessions SET status='CANCELLED',cancelled_at=?,cancelled_by_user_id=?,cancellation_reason=?,updated_at=?,version=version+1 WHERE id=? AND status='SCHEDULED'`).bind(at, input.createdByUserId, cancellationReason, at, sessionId),
        new AuditRepository(this.db).prepareAppend(deliveryAudit(context, "delivery.session_cancelled", "session", sessionId, {
          beforeStatus: "SCHEDULED",
          afterStatus: "CANCELLED",
          reason: cancellationReason,
          calendarExclusionId: id,
        }, at)),
      );
    }

    statements.push(receipt(this.db, input, id, value, impact, cancellationReason, context.requestId, reconciliationGuardCount, at));
    try {
      await new D1AtomicWriter(this.db).commit(statements);
    } catch (error) {
      const raced = await this.publishReplay(input.idempotencyKeyHash, input.requestFingerprint);
      if (raced) return raced;
      mapDeliveryError(error);
    }
    const exclusion = await this.get(id);
    if (!exclusion) deliveryStale("Calendar Exclusion");
    return { exclusion, impact };
  }

  async create(context: RequestContext, input: CalendarExclusionInput): Promise<CalendarExclusion> {
    const value = normalize(input);
    const id = createCanonicalId<"calendar_exclusion">(this.clock().valueOf());
    const at = this.clock().toISOString();
    try {
      await new D1AtomicWriter(this.db).commit([
        insert(this.db, id, value, at),
        new AuditRepository(this.db).prepareAppend(deliveryAudit(context, "delivery.calendar_exclusion_published", "calendar_exclusion", id, {
          centerId: value.centerId,
          scopeType: value.scope.type,
          startsOnLocalDate: value.startsOnLocalDate,
          endsBeforeLocalDate: value.endsBeforeLocalDate,
          reason: value.reason,
        }, at)),
      ]);
    } catch (error) { mapDeliveryError(error); }
    return (await this.get(id))!;
  }

  async get(id: CalendarExclusionId): Promise<CalendarExclusion | null> {
    const row = await this.db.prepare(`SELECT * FROM calendar_exclusions WHERE id=?`).bind(id).first<ExclusionRow>();
    return row ? map(row) : null;
  }

  async archive(context: RequestContext, id: CalendarExclusionId, input: CalendarExclusionArchiveInput): Promise<CalendarExclusion> {
    const current = await this.get(id);
    if (!current) deliveryNotFound("Calendar Exclusion");
    if (current.version !== input.expectedVersion) deliveryStale("Calendar Exclusion");
    const at = this.clock().toISOString();
    const reason = calendarText(input.archiveReason, "archiveReason");
    const event = deliveryAudit(context, "delivery.calendar_exclusion_archived", "calendar_exclusion", id, { beforeVersion: current.version, archiveReason: reason }, at);
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE calendar_exclusions SET status='ARCHIVED',version=version+1,archived_by_user_id=?,archived_at=?,archive_reason=? WHERE id=? AND version=? AND status='ACTIVE'`).bind(input.archivedByUserId, at, reason, id, input.expectedVersion),
        conditionalDeliveryAudit(this.db, event, `changes()=1 AND EXISTS(SELECT 1 FROM calendar_exclusions WHERE id=? AND version=? AND status='ARCHIVED')`, [id, input.expectedVersion + 1]),
      ]);
    } catch (error) { mapDeliveryError(error); }
    const archived = await this.get(id);
    const ownAudit = await this.db.prepare(`SELECT id FROM audit_events WHERE id=?`).bind(event.id).first<{ id: string }>();
    if (!archived || archived.version !== input.expectedVersion + 1 || !ownAudit) deliveryStale("Calendar Exclusion");
    return archived;
  }

  async correct(context: RequestContext, id: CalendarExclusionId, archive: CalendarExclusionArchiveInput, replacement: CalendarExclusionInput): Promise<{ archived: CalendarExclusion; replacement: CalendarExclusion }> {
    const current = await this.get(id);
    if (!current) deliveryNotFound("Calendar Exclusion");
    if (current.version !== archive.expectedVersion) deliveryStale("Calendar Exclusion");
    const value = normalize(replacement);
    const replacementId = createCanonicalId<"calendar_exclusion">(this.clock().valueOf());
    const at = this.clock().toISOString();
    const archiveReason = calendarText(archive.archiveReason, "archiveReason");
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE calendar_exclusions SET status='ARCHIVED',version=version+1,archived_by_user_id=?,archived_at=?,archive_reason=? WHERE id=? AND version=? AND status='ACTIVE'`).bind(archive.archivedByUserId, at, archiveReason, id, archive.expectedVersion),
        conditionalCorrectionInsert(this.db, replacementId, value, at),
        conditionalDeliveryAudit(this.db, deliveryAudit(context, "delivery.calendar_exclusion_archived", "calendar_exclusion", id, { beforeVersion: current.version, archiveReason, replacedByExclusionId: replacementId }, at), `changes()=1 AND EXISTS(SELECT 1 FROM calendar_exclusions WHERE id=? AND version=? AND status='ARCHIVED')`, [id, archive.expectedVersion + 1]),
        conditionalDeliveryAudit(this.db, deliveryAudit(context, "delivery.calendar_exclusion_revised", "calendar_exclusion", replacementId, { replacesExclusionId: id, centerId: value.centerId, scopeType: value.scope.type }, at), `EXISTS(SELECT 1 FROM calendar_exclusions WHERE id=?)`, [replacementId]),
      ]);
    } catch (error) { mapDeliveryError(error); }
    const archived = await this.get(id);
    const created = await this.get(replacementId);
    if (!archived || archived.status !== "ARCHIVED" || !created) deliveryStale("Calendar Exclusion");
    return { archived, replacement: created };
  }

  private async inspectImpact(input: ReturnType<typeof normalizeRange>, effectiveAt: string): Promise<CalendarExclusionImpact> {
    const plan = await this.reconciliationPlan({ ...input, reason: "HOUSE_CLOSURE", reasonDetail: null, createdByUserId: createCanonicalId<"access_user">() }, effectiveAt, true);
    return plan.impact;
  }

  private async reconciliationPlan(input: ReturnType<typeof normalize>, effectiveAt: string, previewOnly = false) {
    const sessions = await this.futureSessions(input, effectiveAt);
    const protectedSessionIds: string[] = [];
    const targets: SessionId[] = [];
    let sessionsWithParticipation = 0;
    let consumedOpenStudioSessions = 0;
    let registrationsToCancel = 0;
    let bookingsToCancel = 0;
    let openStudioClaimsToRelease = 0;
    let openStudioListingsToCancel = 0;

    for (const row of sessions) {
      const sessionId = parseCanonicalId<"session">(row.id);
      const [participation, openStudio] = await Promise.all([
        this.participationClosures.inspect(sessionId),
        this.openStudioClosures.inspect(sessionId),
      ]);
      if (participation.hasParticipation || openStudio.consumedOpenStudio) {
        protectedSessionIds.push(row.id);
        if (participation.hasParticipation) sessionsWithParticipation++;
        if (openStudio.consumedOpenStudio) consumedOpenStudioSessions++;
      }
      registrationsToCancel += participation.registrationsToCancel;
      bookingsToCancel += participation.bookingsToCancel;
      openStudioClaimsToRelease += openStudio.openStudioClaimsToRelease;
      openStudioListingsToCancel += openStudio.openStudioListingsToCancel;
      if (!previewOnly && !participation.hasParticipation && !openStudio.consumedOpenStudio) targets.push(sessionId);
    }

    const affectedRunningClasses = await this.affectedRunningClassCount(input);
    const impact: CalendarExclusionImpact = {
      affectedRunningClasses,
      futureScheduledSessions: sessions.length,
      sessionsWithParticipation,
      consumedOpenStudioSessions,
      registrationsToCancel,
      bookingsToCancel,
      openStudioClaimsToRelease,
      openStudioListingsToCancel,
      sessionsToCancel: sessions.length - protectedSessionIds.length,
    };
    return { targets, protectedSessionIds, impact };
  }

  private async futureSessions(input: ReturnType<typeof normalizeRange>, effectiveAt: string): Promise<SessionRow[]> {
    const scope = scopePredicate(input.scope);
    const rows = await this.db.prepare(`SELECT s.id,s.running_class_id FROM sessions s WHERE s.center_id=? AND s.local_date>=? AND s.local_date<? AND s.status='SCHEDULED' AND s.scheduled_starts_at>? ${scope.sql} ORDER BY s.scheduled_starts_at,s.id`).bind(input.centerId, input.startsOnLocalDate, input.endsBeforeLocalDate, effectiveAt, ...scope.values).all<SessionRow>();
    return rows.results;
  }

  private async affectedRunningClassCount(input: ReturnType<typeof normalizeRange>): Promise<number> {
    const scope = scopePredicateForClass(input.scope);
    const row = await this.db.prepare(`SELECT count(*) count FROM running_classes rc WHERE rc.center_id=? AND rc.status='ACTIVE' ${scope.sql}`).bind(input.centerId, ...scope.values).first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  private async publishReplay(key: string, fingerprint: string): Promise<CalendarExclusionPublishResult | null> {
    const row = await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(PUBLISH_SCOPE, key).first<ReceiptRow>();
    if (!row) return null;
    if (row.request_fingerprint !== fingerprint) {
      throw new DomainError({ code: ErrorCode.Conflict, message: "Calendar exclusion idempotency key was reused with different input", category: "conflict", httpStatus: 409 });
    }
    const result = JSON.parse(row.result_json) as { exclusionId: string; impact: CalendarExclusionImpact };
    const exclusion = await this.get(parseCanonicalId<"calendar_exclusion">(result.exclusionId));
    if (!exclusion) deliveryStale("Calendar Exclusion");
    return { exclusion, impact: result.impact };
  }
}

function normalize(input: CalendarExclusionInput) {
  const range = normalizeRange(input);
  const detail = calendarText(input.reasonDetail, "reasonDetail", input.reason === "OTHER");
  return { ...range, reason: input.reason, reasonDetail: detail, createdByUserId: input.createdByUserId };
}

function normalizeRange(input: Omit<CalendarExclusionInput, "createdByUserId" | "reason" | "reasonDetail">) {
  validateExclusionRange(input.startsOnLocalDate, input.endsBeforeLocalDate);
  return {
    centerId: input.centerId,
    scope: input.scope,
    startsOnLocalDate: input.startsOnLocalDate,
    endsBeforeLocalDate: input.endsBeforeLocalDate,
  };
}

function scopePredicate(scope: CalendarExclusionScope): { sql: string; values: string[] } {
  if (scope.type === "PATH") return { sql: "AND s.path_program_id=?", values: [scope.pathProgramId] };
  if (scope.type === "RUNNING_CLASS") return { sql: "AND s.running_class_id=?", values: [scope.runningClassId] };
  return { sql: "", values: [] };
}

function scopePredicateForClass(scope: CalendarExclusionScope): { sql: string; values: string[] } {
  if (scope.type === "PATH") return { sql: "AND rc.path_program_id=?", values: [scope.pathProgramId] };
  if (scope.type === "RUNNING_CLASS") return { sql: "AND rc.id=?", values: [scope.runningClassId] };
  return { sql: "", values: [] };
}

function conditionalCorrectionInsert(db: D1Database, id: CalendarExclusionId, input: ReturnType<typeof normalize>, at: string): D1PreparedStatement {
  return db.prepare(`INSERT INTO calendar_exclusions(id,center_id,scope_type,path_program_id,running_class_id,starts_on_local_date,ends_before_local_date,reason,reason_detail,status,version,created_by_user_id,created_at) SELECT ?,?,?,?,?,?,?,?,?,'ACTIVE',1,?,? WHERE changes()=1`).bind(id,input.centerId,input.scope.type,input.scope.pathProgramId,input.scope.runningClassId,input.startsOnLocalDate,input.endsBeforeLocalDate,input.reason,input.reasonDetail,input.createdByUserId,at);
}

function insert(db: D1Database, id: CalendarExclusionId, input: ReturnType<typeof normalize>, at: string): D1PreparedStatement {
  return db.prepare(`INSERT INTO calendar_exclusions(id,center_id,scope_type,path_program_id,running_class_id,starts_on_local_date,ends_before_local_date,reason,reason_detail,status,version,created_by_user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,'ACTIVE',1,?,?)`).bind(id, input.centerId, input.scope.type, input.scope.pathProgramId, input.scope.runningClassId, input.startsOnLocalDate, input.endsBeforeLocalDate, input.reason, input.reasonDetail, input.createdByUserId, at);
}

function receipt(
  db: D1Database,
  input: CalendarExclusionReplayEvidence,
  id: CalendarExclusionId,
  value: ReturnType<typeof normalize>,
  impact: CalendarExclusionImpact,
  cancellationReason: string,
  requestId: CanonicalId<"request">,
  reconciliationGuardCount: number,
  at: string,
): D1PreparedStatement {
  const resultJson = JSON.stringify({ exclusionId: id, impact });
  const scope = scopePredicate(value.scope);
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
    SELECT ?,?,?,?,?,CASE WHEN
      (SELECT count(*) FROM sessions WHERE status='CANCELLED' AND cancellation_reason=?)=?
      AND (SELECT count(*) FROM audit_events WHERE request_id=? AND subject_type='session' AND action IN ('participation.calendar_closure_reconciled','open_studio.calendar_closure_reconciled'))=?
      AND NOT EXISTS(SELECT 1 FROM sessions s WHERE s.center_id=? AND s.local_date>=? AND s.local_date<? AND s.status='SCHEDULED' AND s.scheduled_starts_at>? ${scope.sql})
    THEN ? ELSE NULL END,?`).bind(
      createCanonicalId<"command_receipt">(),PUBLISH_SCOPE,input.idempotencyKeyHash,input.requestFingerprint,id,
      cancellationReason,impact.sessionsToCancel,requestId,reconciliationGuardCount,
      value.centerId,value.startsOnLocalDate,value.endsBeforeLocalDate,at,...scope.values,
      resultJson,at,
    );
}
function validateHash(value: string): void {
  if (!/^[0-9a-f]{64}$/.test(value)) throw new DomainError({ code: ErrorCode.InvalidInput, message: "Calendar exclusion idempotency evidence is invalid", category: "validation", httpStatus: 400 });
}

function map(row: ExclusionRow): CalendarExclusion {
  const scope = row.scope_type === "HOUSE"
    ? { type: "HOUSE" as const, pathProgramId: null, runningClassId: null }
    : row.scope_type === "PATH"
      ? { type: "PATH" as const, pathProgramId: parseCanonicalId<"path_program">(row.path_program_id!), runningClassId: null }
      : { type: "RUNNING_CLASS" as const, pathProgramId: null, runningClassId: parseCanonicalId<"running_class">(row.running_class_id!) };
  return {
    id: parseCanonicalId<"calendar_exclusion">(row.id),
    centerId: parseCanonicalId<"center">(row.center_id),
    scope,
    startsOnLocalDate: row.starts_on_local_date,
    endsBeforeLocalDate: row.ends_before_local_date,
    reason: row.reason,
    reasonDetail: row.reason_detail,
    status: row.status,
    version: row.version,
    createdByUserId: parseCanonicalId<"access_user">(row.created_by_user_id),
    createdAt: row.created_at,
    archivedByUserId: row.archived_by_user_id ? parseCanonicalId<"access_user">(row.archived_by_user_id) : null,
    archivedAt: row.archived_at,
    archiveReason: row.archive_reason,
  };
}
