import { AuditRepository } from "../../../../platform/audit/audit-repository";
import type { AuditEvent } from "../../../../platform/audit/audit-event";
import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId } from "../../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../../platform/persistence/atomic-writer";
import type { CenterId } from "../../../center/domain/center";
import type { OperatingCycleReplayEvidence, OperatingCycleRepository } from "../../domain/operating-cycle-repository";
import { parseRhythmKey, type Term, type TermId, type TermWeek, type TermWeekContext, type TermWeekId } from "../../domain/operating-cycle";

interface TermRow {
  scope_type: "CENTER" | "GLOBAL";
  id: string;
  center_id: string;
  code: string;
  display_name: string;
  start_date: string;
  end_date: string;
  created_at: string;
  updated_at: string;
}

interface TermWeekRow {
  id: string;
  term_id: string;
  code: string;
  ordinal: number;
  start_date: string;
  end_date: string;
  rhythm_key: string;
  created_at: string;
  updated_at: string;
}

export class D1OperatingCycleRepository implements OperatingCycleRepository {
  constructor(private readonly executor: D1Database) {}

  async insertTerm(term: Term): Promise<void> {
    try {
      await this.executor.prepare(`
        INSERT INTO terms(scope_type, id, center_id, code, display_name, start_date, end_date, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(term.scopeType ?? "CENTER", term.id, term.centerId, term.code, term.displayName, term.startDate, term.endDate, term.createdAt, term.updatedAt).run();
    } catch (cause) {
      if (hasCause(cause, "UNIQUE constraint failed")) conflict(ErrorCode.TermConflict, "Term code already exists for this Center", cause);
      persistenceUnavailable(cause);
    }
  }

  async insertTermWithAuditAndReceipt(term: Term, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void> {
    const insert = this.executor.prepare(`
      INSERT INTO terms(scope_type, id, center_id, code, display_name, start_date, end_date, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(term.scopeType ?? "CENTER", term.id, term.centerId, term.code, term.displayName, term.startDate, term.endDate, term.createdAt, term.updatedAt);
    try {
      await new D1AtomicWriter(this.executor).commit([
        insert,
        new AuditRepository(this.executor).prepareAppend(event),
        receipt(this.executor, "operating_cycle.term.create", replay, term.id, { termId: term.id }, term.createdAt),
      ]);
    } catch (cause) {
      const raced = await this.replayCreatedTerm("operating_cycle.term.create", replay);
      if (raced) return;
      if (hasCause(cause, "UNIQUE constraint failed: command_receipts")) replayConflict();
      if (hasCause(cause, "UNIQUE constraint failed")) conflict(ErrorCode.TermConflict, "Term code already exists for this Center", cause);
      persistenceUnavailable(cause);
    }
  }

  async findTermById(termId: TermId): Promise<Term | null> {
    try {
      const row = await this.executor.prepare("SELECT * FROM terms WHERE id = ?").bind(termId).first<TermRow>();
      return row ? mapTerm(row) : null;
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }

  async deleteTermWithAuditAndReceipt(termId: TermId, centerId: CenterId, expectedUpdatedAt: string, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void> {
    const deletion = this.executor.prepare("DELETE FROM terms WHERE id = ? AND center_id = ? AND updated_at = ?").bind(termId, centerId, expectedUpdatedAt);
    try {
      await new D1AtomicWriter(this.executor).commit([
        deletion,
        conditionalAudit(this.executor, event),
        receiptAfterAudit(this.executor, "operating_cycle.term.neutralize", replay, termId, { termId, centerId, deleted: true }, event.occurredAt, event.id),
      ]);
      if (!(await this.replayDeletedTerm("operating_cycle.term.neutralize", replay))) staleTermMutation();
    } catch (cause) {
      if (cause instanceof DomainError) throw cause;
      const replayed = await this.replayDeletedTerm("operating_cycle.term.neutralize", replay);
      if (replayed) return;
      if (hasCause(cause, "UNIQUE constraint failed: command_receipts")) replayConflict();
      if (hasCause(cause, "FOREIGN KEY constraint failed")) conflict(ErrorCode.TermConflict, "Term still has TermWeek or operational references and cannot be neutralized", cause);
      persistenceUnavailable(cause);
    }
  }

  async listGlobalTerms(): Promise<Term[]> {
    const rows = await this.executor.prepare("SELECT * FROM terms WHERE scope_type='GLOBAL' ORDER BY start_date,code,id").all<TermRow>();
    return rows.results.map(mapTerm);
  }

  async listTermsForCenter(centerId: CenterId): Promise<Term[]> {
    try {
      const rows = await this.executor.prepare(`
        SELECT * FROM terms WHERE center_id = ? AND scope_type='CENTER' ORDER BY start_date, code, id
      `).bind(centerId).all<TermRow>();
      return rows.results.map(mapTerm);
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }

  async insertTermWeek(termWeek: TermWeek): Promise<void> {
    try {
      await this.executor.prepare(`
        INSERT INTO term_weeks(id, term_id, code, ordinal, start_date, end_date, rhythm_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        termWeek.id,
        termWeek.termId,
        termWeek.code,
        termWeek.ordinal,
        termWeek.startDate,
        termWeek.endDate,
        termWeek.rhythmKey,
        termWeek.createdAt,
        termWeek.updatedAt,
      ).run();
    } catch (cause) {
      if (hasCause(cause, "TERM_WEEK_OUTSIDE_TERM")) conflict(ErrorCode.TermWeekOutsideTerm, "TermWeek dates must lie within its Term", cause);
      if (hasCause(cause, "TERM_WEEK_OVERLAP")) conflict(ErrorCode.TermWeekOverlap, "TermWeeks in one Term must not overlap", cause);
      if (hasCause(cause, "UNIQUE constraint failed")) conflict(ErrorCode.TermWeekConflict, "TermWeek ordinal or code already exists in this Term", cause);
      persistenceUnavailable(cause);
    }
  }

  async insertTermWeekWithAudit(termWeek: TermWeek, event: AuditEvent): Promise<void> {
    const insert = this.executor.prepare(`
      INSERT INTO term_weeks(id, term_id, code, ordinal, start_date, end_date, rhythm_key, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(termWeek.id, termWeek.termId, termWeek.code, termWeek.ordinal, termWeek.startDate, termWeek.endDate, termWeek.rhythmKey, termWeek.createdAt, termWeek.updatedAt);
    try {
      await new D1AtomicWriter(this.executor).commit([insert, new AuditRepository(this.executor).prepareAppend(event)]);
    } catch (cause) {
      if (hasCause(cause, "TERM_WEEK_OUTSIDE_TERM")) conflict(ErrorCode.TermWeekOutsideTerm, "TermWeek dates must lie within its Term", cause);
      if (hasCause(cause, "TERM_WEEK_OVERLAP")) conflict(ErrorCode.TermWeekOverlap, "TermWeeks in one Term must not overlap", cause);
      if (hasCause(cause, "UNIQUE constraint failed")) conflict(ErrorCode.TermWeekConflict, "TermWeek ordinal or code already exists in this Term", cause);
      persistenceUnavailable(cause);
    }
  }

  async insertTermWeekWithAuditAndReceipt(termWeek: TermWeek, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void> {
    const insert = this.executor.prepare(`
      INSERT INTO term_weeks(id, term_id, code, ordinal, start_date, end_date, rhythm_key, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(termWeek.id, termWeek.termId, termWeek.code, termWeek.ordinal, termWeek.startDate, termWeek.endDate, termWeek.rhythmKey, termWeek.createdAt, termWeek.updatedAt);
    try {
      await new D1AtomicWriter(this.executor).commit([
        insert,
        new AuditRepository(this.executor).prepareAppend(event),
        receipt(this.executor, "operating_cycle.term_week.create", replay, termWeek.id, { termWeekId: termWeek.id }, termWeek.createdAt),
      ]);
    } catch (cause) {
      const raced = await this.replayCreatedTermWeek("operating_cycle.term_week.create", replay);
      if (raced) return;
      if (hasCause(cause, "UNIQUE constraint failed: command_receipts")) replayConflict();
      if (hasCause(cause, "TERM_WEEK_OUTSIDE_TERM")) conflict(ErrorCode.TermWeekOutsideTerm, "TermWeek dates must lie within its Term", cause);
      if (hasCause(cause, "TERM_WEEK_OVERLAP")) conflict(ErrorCode.TermWeekOverlap, "TermWeeks in one Term must not overlap", cause);
      if (hasCause(cause, "UNIQUE constraint failed")) conflict(ErrorCode.TermWeekConflict, "TermWeek ordinal or code already exists in this Term", cause);
      persistenceUnavailable(cause);
    }
  }

  async replayCreatedTerm(scope: string, replay: OperatingCycleReplayEvidence): Promise<Term | null> {
    const subjectId = await replaySubject(this.executor, scope, replay);
    return subjectId ? this.findTermById(parseCanonicalId<"term">(subjectId)) : null;
  }

  async replayDeletedTerm(scope: string, replay: OperatingCycleReplayEvidence): Promise<{ termId: TermId; centerId: CenterId; deleted: true } | null> {
    return replayResult<{ termId: TermId; centerId: CenterId; deleted: true }>(this.executor, scope, replay);
  }

  async replayCreatedTermWeek(scope: string, replay: OperatingCycleReplayEvidence): Promise<TermWeek | null> {
    const subjectId = await replaySubject(this.executor, scope, replay);
    if (!subjectId) return null;
    const row = await this.executor.prepare("SELECT * FROM term_weeks WHERE id = ?").bind(subjectId).first<TermWeekRow>();
    return row ? mapTermWeek(row) : null;
  }

  async replayUpdatedTermWeek(scope: string, replay: OperatingCycleReplayEvidence): Promise<TermWeek | null> {
    const result = await replayResult<{ termWeek: TermWeek }>(this.executor, scope, replay);
    return result?.termWeek ?? null;
  }

  async replayDeletedTermWeek(scope: string, replay: OperatingCycleReplayEvidence): Promise<{ termWeekId: TermWeekId; centerId: CenterId; deleted: true } | null> {
    return replayResult<{ termWeekId: TermWeekId; centerId: CenterId; deleted: true }>(this.executor, scope, replay);
  }

  async findTermWeekById(termWeekId: TermWeekId): Promise<TermWeek | null> {
    try {
      const row = await this.executor.prepare("SELECT * FROM term_weeks WHERE id = ?").bind(termWeekId).first<TermWeekRow>();
      return row ? mapTermWeek(row) : null;
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }

  async updateTermWeekWithAuditAndReceipt(termWeek: TermWeek, expectedUpdatedAt: string, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void> {
    const update = this.executor.prepare(`
      UPDATE term_weeks
      SET code = ?, ordinal = ?, start_date = ?, end_date = ?, rhythm_key = ?, updated_at = ?
      WHERE id = ? AND updated_at = ?
    `).bind(termWeek.code, termWeek.ordinal, termWeek.startDate, termWeek.endDate, termWeek.rhythmKey, termWeek.updatedAt, termWeek.id, expectedUpdatedAt);
    try {
      await new D1AtomicWriter(this.executor).commit([
        update,
        conditionalAudit(this.executor, event),
        receiptAfterAudit(this.executor, "operating_cycle.term_week.update", replay, termWeek.id, { termWeek }, termWeek.updatedAt, event.id),
      ]);
      const replayed = await this.replayUpdatedTermWeek("operating_cycle.term_week.update", replay);
      if (!replayed) staleMutation();
    } catch (cause) {
      if (cause instanceof DomainError) throw cause;
      const replayed = await this.replayUpdatedTermWeek("operating_cycle.term_week.update", replay);
      if (replayed) return;
      if (hasCause(cause, "UNIQUE constraint failed: command_receipts")) replayConflict();
      if (hasCause(cause, "TERM_WEEK_OUTSIDE_TERM")) conflict(ErrorCode.TermWeekOutsideTerm, "TermWeek dates must lie within its Term", cause);
      if (hasCause(cause, "TERM_WEEK_WORKFORCE_CONTAINMENT")) conflict(ErrorCode.TermWeekConflict, "TermWeek dates cannot exclude existing Workforce availability or assignments", cause);
      if (hasCause(cause, "TERM_WEEK_OVERLAP")) conflict(ErrorCode.TermWeekOverlap, "TermWeeks in one Term must not overlap", cause);
      if (hasCause(cause, "UNIQUE constraint failed")) conflict(ErrorCode.TermWeekConflict, "TermWeek ordinal or code already exists in this Term", cause);
      persistenceUnavailable(cause);
    }
  }

  async deleteTermWeekWithAuditAndReceipt(termWeekId: TermWeekId, centerId: CenterId, expectedUpdatedAt: string, event: AuditEvent, replay: OperatingCycleReplayEvidence): Promise<void> {
    const deletion = this.executor.prepare("DELETE FROM term_weeks WHERE id = ? AND updated_at = ?").bind(termWeekId, expectedUpdatedAt);
    try {
      await new D1AtomicWriter(this.executor).commit([
        deletion,
        conditionalAudit(this.executor, event),
        receiptAfterAudit(this.executor, "operating_cycle.term_week.delete", replay, termWeekId, { termWeekId, centerId, deleted: true }, event.occurredAt, event.id),
      ]);
      const replayed = await this.replayDeletedTermWeek("operating_cycle.term_week.delete", replay);
      if (!replayed) staleMutation();
    } catch (cause) {
      if (cause instanceof DomainError) throw cause;
      const replayed = await this.replayDeletedTermWeek("operating_cycle.term_week.delete", replay);
      if (replayed) return;
      if (hasCause(cause, "UNIQUE constraint failed: command_receipts")) replayConflict();
      if (hasCause(cause, "FOREIGN KEY constraint failed")) conflict(ErrorCode.TermWeekConflict, "TermWeek is already referenced by operational data and cannot be deleted", cause);
      persistenceUnavailable(cause);
    }
  }

  async listTermWeeks(termId: TermId): Promise<TermWeek[]> {
    try {
      const rows = await this.executor.prepare(`
        SELECT * FROM term_weeks WHERE term_id = ? ORDER BY ordinal, code, id
      `).bind(termId).all<TermWeekRow>();
      return rows.results.map(mapTermWeek);
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }

  async findTermWeeksForDate(termId: TermId, centerId: CenterId, date: string): Promise<TermWeek[]> {
    try {
      const rows = await this.executor.prepare(`
        SELECT tw.*
        FROM term_weeks tw
        INNER JOIN terms t ON t.id = tw.term_id
        WHERE tw.term_id = ? AND t.scope_type='CENTER' AND t.center_id = ? AND ? BETWEEN tw.start_date AND tw.end_date
        ORDER BY tw.ordinal, tw.id
        LIMIT 2
      `).bind(termId, centerId, date).all<TermWeekRow>();
      return rows.results.map(mapTermWeek);
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }

  async findTermWeekContext(termWeekId: TermWeekId): Promise<TermWeekContext | null> {
    try {
      const row = await this.executor.prepare(`
        SELECT tw.id, t.center_id, t.scope_type, tw.start_date, tw.end_date
        FROM term_weeks tw JOIN terms t ON t.id = tw.term_id
        WHERE tw.id = ?
      `).bind(termWeekId).first<{ id: string; center_id: string; scope_type: "CENTER" | "GLOBAL"; start_date: string; end_date: string }>();
      return row ? {
        id: parseCanonicalId<"term-week">(row.id),
        scopeType: row.scope_type,
        centerId: parseCanonicalId<"center">(row.center_id),
        startDate: row.start_date,
        endDate: row.end_date,
      } : null;
    } catch (cause) {
      persistenceUnavailable(cause);
    }
  }
}

function mapTerm(row: TermRow): Term {
  return {
    scopeType: row.scope_type,
    id: parseCanonicalId<"term">(row.id),
    centerId: parseCanonicalId<"center">(row.center_id),
    code: row.code,
    displayName: row.display_name,
    startDate: row.start_date,
    endDate: row.end_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTermWeek(row: TermWeekRow): TermWeek {
  return {
    id: parseCanonicalId<"term-week">(row.id),
    termId: parseCanonicalId<"term">(row.term_id),
    code: row.code,
    ordinal: row.ordinal,
    startDate: row.start_date,
    endDate: row.end_date,
    rhythmKey: parseRhythmKey(row.rhythm_key),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function receipt(db: D1Database, scope: string, replay: OperatingCycleReplayEvidence, subjectId: string, result: unknown, at: string) {
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`)
    .bind(createCanonicalId<"command_receipt">(), scope, replay.idempotencyKeyHash, replay.requestFingerprint, subjectId, JSON.stringify(result), at);
}

async function replaySubject(db: D1Database, scope: string, replay: OperatingCycleReplayEvidence): Promise<string | null> {
  const row = await db.prepare(`SELECT request_fingerprint,subject_id FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`)
    .bind(scope, replay.idempotencyKeyHash).first<{ request_fingerprint: string; subject_id: string }>();
  if (!row) return null;
  if (row.request_fingerprint !== replay.requestFingerprint) replayConflict();
  return row.subject_id;
}

async function replayResult<T>(db: D1Database, scope: string, replay: OperatingCycleReplayEvidence): Promise<T | null> {
  const row = await db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`)
    .bind(scope, replay.idempotencyKeyHash).first<{ request_fingerprint: string; result_json: string }>();
  if (!row) return null;
  if (row.request_fingerprint !== replay.requestFingerprint) replayConflict();
  try {
    return JSON.parse(row.result_json) as T;
  } catch (cause) {
    persistenceUnavailable(cause);
  }
}

function conditionalAudit(db: D1Database, event: AuditEvent): D1PreparedStatement {
  return db.prepare(`
    INSERT INTO audit_events (
      id, occurred_at, request_id, actor_type, actor_id, action,
      subject_type, subject_id, outcome, environment, payload_json, schema_version
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE changes() = 1
  `).bind(
    event.id, event.occurredAt, event.requestId, event.actorType, event.actorId, event.action,
    event.subjectType, event.subjectId, event.outcome, event.environment, JSON.stringify(event.payload), event.schemaVersion,
  );
}

function receiptAfterAudit(db: D1Database, scope: string, replay: OperatingCycleReplayEvidence, subjectId: string, result: unknown, at: string, auditEventId: string): D1PreparedStatement {
  return db.prepare(`
    INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
    SELECT ?,?,?,?,?,?,?
    WHERE EXISTS (SELECT 1 FROM audit_events WHERE id=?)
  `).bind(createCanonicalId<"command_receipt">(), scope, replay.idempotencyKeyHash, replay.requestFingerprint, subjectId, JSON.stringify(result), at, auditEventId);
}

function staleTermMutation(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Term changed since it was loaded; refresh before retrying", category: "conflict", httpStatus: 409 });
}

function staleMutation(): never {
  throw new DomainError({
    code: ErrorCode.Conflict,
    message: "TermWeek changed since it was loaded; refresh before retrying",
    category: "conflict",
    httpStatus: 409,
  });
}

function replayConflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Idempotency key was reused with a different Operating Cycle request", category: "conflict", httpStatus: 409 });
}

function hasCause(cause: unknown, fragment: string): boolean {
  return cause instanceof Error && cause.message.includes(fragment);
}

function conflict(code: typeof ErrorCode.TermConflict | typeof ErrorCode.TermWeekConflict | typeof ErrorCode.TermWeekOutsideTerm | typeof ErrorCode.TermWeekOverlap, message: string, cause: unknown): never {
  throw new DomainError({ code, message, category: "conflict", httpStatus: 409, cause });
}

function persistenceUnavailable(cause: unknown): never {
  if (cause instanceof DomainError && cause.code === ErrorCode.OperatingCycleInvalidInput) {
    // Persisted domain-invalid rows are a non-retryable data-integrity failure, not D1 downtime.
    throw new DomainError({ code: ErrorCode.Internal, message: "Operating Cycle stored data violates its contract", category: "internal", httpStatus: 500, cause });
  }
  throw new DomainError({
    code: ErrorCode.DatabaseUnavailable,
    message: "Operating Cycle persistence is unavailable",
    category: "infrastructure",
    httpStatus: 503,
    retryable: true,
    cause,
  });
}
