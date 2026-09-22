import { AuditRepository } from "../../../../platform/audit/audit-repository";
import type { AuditEvent } from "../../../../platform/audit/audit-event";
import { DomainError } from "../../../../platform/errors/domain-error";
import { ErrorCode } from "../../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../../platform/persistence/atomic-writer";
import type { CenterId } from "../../../center/domain/center";
import type { OperatingCycleRepository } from "../../domain/operating-cycle-repository";
import { parseRhythmKey, type Term, type TermId, type TermWeek, type TermWeekContext, type TermWeekId } from "../../domain/operating-cycle";

interface TermRow {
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
        INSERT INTO terms(id, center_id, code, display_name, start_date, end_date, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(term.id, term.centerId, term.code, term.displayName, term.startDate, term.endDate, term.createdAt, term.updatedAt).run();
    } catch (cause) {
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

  async listTermsForCenter(centerId: CenterId): Promise<Term[]> {
    try {
      const rows = await this.executor.prepare(`
        SELECT * FROM terms WHERE center_id = ? ORDER BY start_date, code, id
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
        WHERE tw.term_id = ? AND t.center_id = ? AND ? BETWEEN tw.start_date AND tw.end_date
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
        SELECT tw.id, t.center_id, tw.start_date, tw.end_date
        FROM term_weeks tw JOIN terms t ON t.id = tw.term_id
        WHERE tw.id = ?
      `).bind(termWeekId).first<{ id: string; center_id: string; start_date: string; end_date: string }>();
      return row ? {
        id: parseCanonicalId<"term-week">(row.id),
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

function hasCause(cause: unknown, fragment: string): boolean {
  return cause instanceof Error && cause.message.includes(fragment);
}

function conflict(code: typeof ErrorCode.TermConflict | typeof ErrorCode.TermWeekConflict | typeof ErrorCode.TermWeekOutsideTerm | typeof ErrorCode.TermWeekOverlap, message: string, cause: unknown): never {
  throw new DomainError({ code, message, category: "conflict", httpStatus: 409, cause });
}

function persistenceUnavailable(cause: unknown): never {
  throw new DomainError({
    code: ErrorCode.DatabaseUnavailable,
    message: "Operating Cycle persistence is unavailable",
    category: "infrastructure",
    httpStatus: 503,
    retryable: true,
    cause,
  });
}
