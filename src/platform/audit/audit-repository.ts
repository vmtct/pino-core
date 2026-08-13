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

  prepareAppendWhenRecordExists(
    event: AuditEvent,
    table: "parent_auth_sessions" | "student_trials" | "guardian_relationships" | "identity_promotions" | "upgrade_intents" | "subscriptions" | "subscription_pauses" | "enrollments" | "bookings",
    id: string,
  ): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO audit_events (
        id, occurred_at, request_id, actor_type, actor_id, action,
        subject_type, subject_id, outcome, environment, payload_json, schema_version
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM ${table} WHERE id = ?)
    `).bind(
      event.id, event.occurredAt, event.requestId, event.actorType, event.actorId,
      event.action, event.subjectType, event.subjectId, event.outcome, event.environment,
      JSON.stringify(event.payload), event.schemaVersion, id,
    );
  }
}
