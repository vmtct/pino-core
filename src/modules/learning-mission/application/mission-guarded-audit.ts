import type {AuditEvent} from '../../../platform/audit/audit-event';
/** Abort the entire atomic D1 batch if the versioned Mission UPDATE did not commit. */
export function guardedMissionAudit(db:D1Database,event:AuditEvent,id:string,version:number,updatedAt:string):D1PreparedStatement{
 return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
 SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(SELECT 1 FROM learning_missions WHERE id=? AND version=? AND updated_at=?)
 THEN ? ELSE json_extract('!', '$') END,?`).bind(
 event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,
 event.subjectType,event.subjectId,event.outcome,event.environment,id,version,updatedAt,
 JSON.stringify(event.payload),event.schemaVersion);
}
