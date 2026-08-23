import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import type { AuditEvent } from "../../../platform/audit/audit-event";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export function auditFor(context:RequestContext,action:string,subjectType:string,subjectId:CanonicalId,payload:Record<string,unknown>,at:string):AuditEvent{return createAuditEvent(context,action,subjectType,subjectId,payload,undefined,at);}
export function conditionalAudit(db:D1Database,event:AuditEvent,predicate:string,args:unknown[]):D1PreparedStatement{return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);}
export function notFound(entity:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${entity} was not found`,category:"not_found",httpStatus:404});}
export function stale(entity:string):never{throw new DomainError({code:ErrorCode.Conflict,message:`${entity} version is stale`,category:"conflict",httpStatus:409});}
export function mapCatalogError(error:unknown):never{const message=String(error);if(message.includes("CATALOG_PATH_MISMATCH"))throw new DomainError({code:ErrorCode.CatalogPathMismatch,message:"Catalog references must belong to the same Path",category:"conflict",httpStatus:409,cause:error});if(message.includes("ARCHIVED_RECORD_IMMUTABLE"))throw new DomainError({code:ErrorCode.Conflict,message:"Archived catalog records cannot be reactivated",category:"conflict",httpStatus:409,cause:error});if(message.includes("UNIQUE"))throw new DomainError({code:ErrorCode.Conflict,message:"Catalog identity already exists",category:"conflict",httpStatus:409,cause:error});throw error;}
