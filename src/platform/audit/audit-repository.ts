import type { SqlExecutor } from "../persistence/sql-executor";
import type { AuditEvent } from "./audit-event";

export class AuditRepository {
  constructor(readonly executor: SqlExecutor) {}

  prepareAppend(event: AuditEvent): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO audit_events (
        id, occurred_at, request_id, actor_type, actor_id, action,
        subject_type, subject_id, outcome, environment, payload_json, schema_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      event.id,
      event.occurredAt,
      event.requestId,
      event.actorType,
      event.actorId,
      event.action,
      event.subjectType,
      event.subjectId,
      event.outcome,
      event.environment,
      JSON.stringify(event.payload),
      event.schemaVersion,
    );
  }

  /**
   * Append an audit event only when its privileged state transition is already
   * visible within the same D1 batch. The invalid JSON sentinel violates the
   * table CHECK if the guard does not hold, aborting and rolling back the
   * entire batch rather than silently committing state without audit.
   */
  prepareAppendGuarded(
    event: AuditEvent,
    guardSelectSql: string,
    guardValues: readonly unknown[],
  ): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO audit_events (
        id, occurred_at, request_id, actor_type, actor_id, action,
        subject_type, subject_id, outcome, environment, payload_json, schema_version
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        CASE WHEN EXISTS (${guardSelectSql}) THEN ? ELSE '!' END, ?
      WHERE EXISTS (SELECT 1 FROM ai_change_sets WHERE id=? AND status='APPLIED')
    `).bind(
      event.id,
      event.occurredAt,
      event.requestId,
      event.actorType,
      event.actorId,
      event.action,
      event.subjectType,
      event.subjectId,
      event.outcome,
      event.environment,
      ...guardValues,
      JSON.stringify(event.payload),
      event.schemaVersion,
      guardValues[0],
    );
  }
}
