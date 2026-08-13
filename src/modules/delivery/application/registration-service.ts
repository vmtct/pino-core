import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { normalizeEmail, normalizeVietnamesePhone } from "../../shared/contact-identifiers";
import { requireDate, requireText } from "../../shared/validation";
import type { RegistrationResult } from "../domain/models";
import { DeliveryRepository } from "../infrastructure/d1/delivery-repository";
import { sha256, stableJson } from "./hashing";

export interface SubmitOpenStudioRegistrationInput {
  sessionId: CanonicalId<"session">; contactName:string; phone:string; email?:string; childName:string; childDateOfBirth?:string;
  authenticatedParentId?:CanonicalId<"parent">; canonicalStudentId?:CanonicalId<"student">;
}

export class RegistrationService {
  constructor(private readonly db:D1Database) {}

  async submit(context:RequestContext,input:SubmitOpenStudioRegistrationInput,idempotencyKey:string,now=new Date()):Promise<RegistrationResult> {
    const normalized={ sessionId:input.sessionId,contactName:requireText(input.contactName,"contactName"),phone:normalizeVietnamesePhone(input.phone),email:input.email?normalizeEmail(input.email):null,childName:requireText(input.childName,"childName"),childDateOfBirth:input.childDateOfBirth?requireDate(input.childDateOfBirth,"childDateOfBirth"):null,canonicalStudentId:input.canonicalStudentId??null };
    if ((input.authenticatedParentId===undefined)!==(input.canonicalStudentId===undefined)) throw invalid("canonicalStudentId");
    const keyHash=await sha256(requireText(idempotencyKey,"Idempotency-Key",255));
    const fingerprint=await sha256(stableJson(normalized));
    const repository=new DeliveryRepository(this.db);
    const existing=await repository.getRegistrationByKey(keyHash);
    if (existing) { if(existing.fingerprint!==fingerprint) throw conflict(); return existing.result; }
    if (input.canonicalStudentId && !(await this.isGuardian(input.authenticatedParentId!,input.canonicalStudentId))) throw new DomainError({code:ErrorCode.Unauthorized,message:"The selected Student is not available to this Parent",category:"forbidden",httpStatus:403});
    const id=createCanonicalId<"public_registration">(); const holdId=createCanonicalId<"capacity_hold">(); const occurredAt=now.toISOString();
    const audit=new AuditRepository(this.db);
    const insert=this.db.prepare(`INSERT INTO lead_public_registrations(id,session_id,contact_name,contact_phone,contact_phone_normalized,contact_email,contact_email_normalized,child_name,child_date_of_birth,registration_status,canonical_student_id,student_association_type,submission_key_hash,submission_fingerprint,submitted_at)
      VALUES(?,?,?,?,?,?,?,?,?,'holding',?,?,?, ?,?)`).bind(id,input.sessionId,normalized.contactName,input.phone.trim(),normalized.phone,input.email?.trim()??null,normalized.email,normalized.childName,normalized.childDateOfBirth,input.canonicalStudentId??null,input.canonicalStudentId?'authenticated_parent_selection':'none',keyHash,fingerprint,occurredAt);
    const hold=this.db.prepare(`INSERT INTO capacity_holds(id,session_id,source_type,source_id,public_registration_id,booking_id,quantity,status,created_at,expires_at,created_request_id)
      SELECT ?,?,'public_registration',?,?,NULL,1,'active',?,CASE WHEN unixepoch(?, '+24 hours')<unixepoch(booking_closes_at) THEN strftime('%Y-%m-%dT%H:%M:%fZ',?, '+24 hours') ELSE booking_closes_at END,? FROM sessions WHERE id=?`).bind(holdId,input.sessionId,id,id,occurredAt,occurredAt,occurredAt,context.requestId,input.sessionId);
    try { await new D1AtomicWriter(this.db).commit([insert,hold,audit.prepareAppend(createAuditEvent(context,"open_studio.registration_submitted","public_registration",id,{sessionId:input.sessionId},input.authenticatedParentId?{type:"parent",id:input.authenticatedParentId}:{type:"public",id:null},occurredAt)),audit.prepareAppend(createAuditEvent(context,"open_studio.capacity_held","capacity_hold",holdId,{sessionId:input.sessionId,quantity:1},undefined,occurredAt))]); }
    catch(error) { const raced=await repository.getRegistrationByKey(keyHash); if(raced){if(raced.fingerprint!==fingerprint)throw conflict();return raced.result;} throw mapCapacityError(error); }
    return (await repository.getRegistrationByKey(keyHash))!.result;
  }

  private async isGuardian(parentId:CanonicalId<"parent">,studentId:CanonicalId<"student">):Promise<boolean>{ return (await this.db.prepare(`SELECT 1 ok FROM guardian_relationships WHERE parent_id=? AND student_id=? AND revoked_at IS NULL`).bind(parentId,studentId).first())!==null; }
}

export function mapCapacityError(error:unknown):DomainError { const message=error instanceof Error?error.message:String(error); if(message.includes("SESSION_FULL"))return new DomainError({code:ErrorCode.SessionFull,message:"The Session is full",category:"conflict",httpStatus:409}); if(message.includes("SESSION_NOT_OPEN"))return new DomainError({code:ErrorCode.SessionNotOpen,message:"The Session is not open for registration",category:"conflict",httpStatus:409}); return new DomainError({code:ErrorCode.Internal,message:"The registration could not be completed",category:"infrastructure",httpStatus:500,cause:error}); }
function conflict():DomainError{return new DomainError({code:ErrorCode.IdempotencyConflict,message:"The idempotency key was already used for a different request",category:"conflict",httpStatus:409});}
function invalid(field:string):DomainError{return new DomainError({code:ErrorCode.InvalidInput,message:"The request contains invalid data",category:"validation",httpStatus:400,details:{field}});}
