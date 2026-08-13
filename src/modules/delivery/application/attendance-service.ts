import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId,type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { GuardianRelationshipKind,IdentityResolution } from "../../identity/domain/models";
import { trialDates } from "../../identity/domain/trial";
import { DeliveryRepository } from "../infrastructure/d1/delivery-repository";
import { sha256,stableJson } from "./hashing";

type GuardianResolution={kind:"create";relationshipKind:GuardianRelationshipKind}|{kind:"reuse";id:CanonicalId<"guardian_relationship">};
export interface RecordAttendanceInput { registrationId:CanonicalId<"public_registration">; status:"attended"|"no_show"; occurredAt:string; onPremise:boolean; provenanceType:string; provenanceReference:string; parent?:IdentityResolution<"parent">; student?:IdentityResolution<"student">; guardian?:GuardianResolution; authenticatedParentId?:CanonicalId<"parent">; }
export interface AttendanceResult { attendanceId:CanonicalId<"attendance">; studentId:CanonicalId<"student">|null; promotionId:CanonicalId<"identity_promotion">|null; trialId:CanonicalId<"student_trial">|null; }

export class AttendanceService {
  constructor(private readonly db:D1Database){}
  async record(context:RequestContext,input:RecordAttendanceInput,idempotencyKey:string,recordedAt=new Date()):Promise<AttendanceResult>{
    const keyHash=await sha256(idempotencyKey); const fingerprint=await sha256(stableJson({...input}));
    const existing=await this.db.prepare(`SELECT id,student_id FROM attendance_records WHERE command_key_hash=?`).bind(keyHash).first<{id:string;student_id:string|null}>();
    if(existing){const stored=await this.db.prepare(`SELECT command_fingerprint FROM attendance_records WHERE id=?`).bind(existing.id).first<{command_fingerprint:string}>();if(stored?.command_fingerprint!==fingerprint)throw conflict();return this.result(existing.id,existing.student_id);}
    const registration=await new DeliveryRepository(this.db).getRegistration(input.registrationId);
    if(!registration||registration.registration_status!=="confirmed")throw transition();
    if(new Date(input.occurredAt)<new Date(await this.sessionStart(registration.session_id)))throw transition("Attendance cannot be recorded before Session start");
    const existingStudent=registration.canonical_student_id?registration.canonical_student_id:null;
    if(input.status==='no_show')return this.recordNoShow(context,input,keyHash,fingerprint,registration.session_id,existingStudent,recordedAt);
    if(!input.onPremise)throw new DomainError({code:ErrorCode.AttendanceNotEligible,message:"Attended activation must be on-premise",category:"validation",httpStatus:400});
    let parentId:CanonicalId<"parent">|null=null; let studentId:CanonicalId<"student">; let relationshipId:CanonicalId<"guardian_relationship">|null=null; let promotionId:CanonicalId<"identity_promotion">|null=null;
    const statements:D1PreparedStatement[]=[]; const at=recordedAt.toISOString(); const attendanceId=createCanonicalId<"attendance">();
    if(existingStudent){studentId=existingStudent as CanonicalId<"student">;if(!input.authenticatedParentId||!(await this.guardianExists(input.authenticatedParentId,studentId)))throw new DomainError({code:ErrorCode.Unauthorized,message:"Trusted Parent and Student association required",category:"forbidden",httpStatus:403});}
    else {
      if(!input.parent||!input.student||!input.guardian||!registration.child_date_of_birth)throw transition("Explicit identity resolution and child DOB are required");
      parentId=input.parent.kind==='reuse'?input.parent.id:createCanonicalId<"parent">(); studentId=input.student.kind==='reuse'?input.student.id:createCanonicalId<"student">(); relationshipId=input.guardian.kind==='reuse'?input.guardian.id:createCanonicalId<"guardian_relationship">(); promotionId=createCanonicalId<"identity_promotion">();
      statements.push(this.db.prepare(`UPDATE lead_public_registrations SET promotion_claim_id=? WHERE id=? AND registration_status='confirmed' AND promotion_claim_id IS NULL`).bind(promotionId,input.registrationId));
      if(input.parent.kind==='create'){
        statements.push(this.db.prepare(`INSERT INTO parents(id,display_name,created_at,updated_at) SELECT ?,contact_name,?,? FROM lead_public_registrations WHERE id=? AND promotion_claim_id=?`).bind(parentId,at,at,input.registrationId,promotionId));
        statements.push(this.db.prepare(`INSERT INTO parent_contact_identifiers(id,parent_id,kind,normalized_value,display_value,is_primary,created_at) SELECT ?,?,'phone',contact_phone_normalized,contact_phone,1,? FROM lead_public_registrations WHERE id=? AND promotion_claim_id=?`).bind(createCanonicalId<"parent_contact">(),parentId,at,input.registrationId,promotionId));
      }
      if(input.student.kind==='create')statements.push(this.db.prepare(`INSERT INTO students(id,display_name,date_of_birth,created_at,updated_at) SELECT ?,child_name,child_date_of_birth,?,? FROM lead_public_registrations WHERE id=? AND promotion_claim_id=?`).bind(studentId,at,at,input.registrationId,promotionId));
      if(input.guardian.kind==='create')statements.push(this.db.prepare(`INSERT INTO guardian_relationships(id,parent_id,student_id,relationship_kind,granted_at) VALUES(?,?,?,?,?)`).bind(relationshipId,parentId,studentId,input.guardian.relationshipKind,at));
      statements.push(this.db.prepare(`INSERT INTO identity_promotions(id,public_registration_id,parent_id,student_id,guardian_relationship_id,parent_resolution,student_resolution,evidence_reference,evidence_type,evidence_provenance,evidence_occurred_at,promoted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).bind(promotionId,input.registrationId,parentId,studentId,relationshipId,input.parent.kind==='create'?'created':'reused',input.student.kind==='create'?'created':'reused',input.provenanceReference,'attendance_record',input.provenanceType,input.occurredAt,at));
      statements.push(this.db.prepare(`UPDATE lead_public_registrations SET status='promoted',promoted_at=?,canonical_student_id=?,student_association_type='attendance_resolution' WHERE id=? AND promotion_claim_id=?`).bind(at,studentId,input.registrationId,promotionId));
    }
    statements.push(this.db.prepare(`INSERT INTO attendance_records(id,session_id,public_registration_id,student_id,attendance_status,occurred_at,on_premise,provenance_type,provenance_reference,command_key_hash,command_fingerprint,recorded_at,recorded_request_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(attendanceId,registration.session_id,input.registrationId,studentId,'attended',input.occurredAt,1,input.provenanceType,input.provenanceReference,keyHash,fingerprint,at,context.requestId));
    const dates=trialDates(input.occurredAt); const trialId=createCanonicalId<"student_trial">();
    statements.push(this.db.prepare(`INSERT INTO student_trials(id,student_id,activated_at,starts_on,ends_on,evidence_reference,evidence_type,evidence_provenance,evidence_occurred_at,created_request_id) SELECT ?,?,?,?,?,?,'attendance_record',?,?,? WHERE NOT EXISTS(SELECT 1 FROM student_trials WHERE student_id=?)`).bind(trialId,studentId,at,dates.startsOn,dates.endsOnExclusive,input.provenanceReference,input.provenanceType,input.occurredAt,context.requestId,studentId));
    statements.push(this.db.prepare(`UPDATE lead_public_registrations SET registration_status='attended',attended_at=? WHERE id=? AND registration_status='confirmed'`).bind(input.occurredAt,input.registrationId));
    const audit=new AuditRepository(this.db); statements.push(audit.prepareAppend(createAuditEvent(context,"open_studio.attendance_recorded","attendance",attendanceId,{registrationId:input.registrationId,studentId},undefined,at)));
    if(promotionId)statements.push(audit.prepareAppend(createAuditEvent(context,"identity.promoted","identity_promotion",promotionId,{registrationId:input.registrationId,parentId,studentId,relationshipId},undefined,at)));
    statements.push(audit.prepareAppendWhenRecordExists(createAuditEvent(context,"student_trial.activated","student_trial",trialId,{studentId,startsOn:dates.startsOn,endsOnExclusive:dates.endsOnExclusive},undefined,at),"student_trials",trialId));
    statements.push(this.receipt("attendance.record",keyHash,fingerprint,attendanceId,{attendanceId,studentId,promotionId},at));
    await new D1AtomicWriter(this.db).commit(statements);
    return this.result(attendanceId,studentId);
  }

  private async recordNoShow(context:RequestContext,input:RecordAttendanceInput,keyHash:string,fingerprint:string,sessionId:string,studentId:string|null,recordedAt:Date):Promise<AttendanceResult>{const id=createCanonicalId<"attendance">();const at=recordedAt.toISOString();await new D1AtomicWriter(this.db).commit([this.db.prepare(`INSERT INTO attendance_records(id,session_id,public_registration_id,student_id,attendance_status,occurred_at,on_premise,provenance_type,provenance_reference,command_key_hash,command_fingerprint,recorded_at,recorded_request_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,sessionId,input.registrationId,studentId,'no_show',input.occurredAt,input.onPremise?1:0,input.provenanceType,input.provenanceReference,keyHash,fingerprint,at,context.requestId),this.db.prepare(`UPDATE lead_public_registrations SET registration_status='no_show',no_show_at=? WHERE id=? AND registration_status='confirmed'`).bind(input.occurredAt,input.registrationId),new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"open_studio.no_show_recorded","attendance",id,{registrationId:input.registrationId},undefined,at)),this.receipt("attendance.record",keyHash,fingerprint,id,{attendanceId:id},at)]);return{attendanceId:id,studentId:studentId as CanonicalId<"student">|null,promotionId:null,trialId:null};}
  private receipt(scope:string,key:string,fingerprint:string,subject:string,result:Record<string,unknown>,at:string):D1PreparedStatement{return this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),scope,key,fingerprint,subject,JSON.stringify(result),at);}
  private async guardianExists(parent:CanonicalId<"parent">,student:CanonicalId<"student">):Promise<boolean>{return(await this.db.prepare(`SELECT 1 FROM guardian_relationships WHERE parent_id=? AND student_id=? AND revoked_at IS NULL`).bind(parent,student).first())!==null;}
  private async sessionStart(id:string):Promise<string>{return(await this.db.prepare(`SELECT starts_at FROM sessions WHERE id=?`).bind(id).first<{starts_at:string}>())?.starts_at??"9999-12-31";}
  private async result(attendanceId:string,studentId:string|null):Promise<AttendanceResult>{const p=await this.db.prepare(`SELECT id FROM identity_promotions WHERE public_registration_id=(SELECT public_registration_id FROM attendance_records WHERE id=?)`).bind(attendanceId).first<{id:string}>();const t=studentId?await this.db.prepare(`SELECT id FROM student_trials WHERE student_id=?`).bind(studentId).first<{id:string}>():null;return{attendanceId:attendanceId as CanonicalId<"attendance">,studentId:studentId as CanonicalId<"student">|null,promotionId:p?.id as CanonicalId<"identity_promotion">??null,trialId:t?.id as CanonicalId<"student_trial">??null};}
}
function conflict():DomainError{return new DomainError({code:ErrorCode.IdempotencyConflict,message:"Idempotency key conflict",category:"conflict",httpStatus:409});} function transition(message="Invalid registration lifecycle transition"):DomainError{return new DomainError({code:ErrorCode.InvalidLifecycleTransition,message,category:"conflict",httpStatus:409});}
