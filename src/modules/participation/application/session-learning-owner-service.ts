import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {StaffMemberService} from "../../workforce/application/staff-member-service";
import type {SessionLearningOwner,SessionLearningOwnerCommand} from "../domain/session-learning-owner";
import {participationAudit,reason,receipt,replay} from "./participation-support";

interface OwnerRow{
  session_id:string;staff_member_id:string;assigned_at:string;
  assigned_by_user_id:string|null;assignment_source:"OPERATOR"|"MIGRATION";last_command_idempotency_key_hash:string|null;change_reason:string|null;updated_at:string;version:number;
}
interface StoredOwner{
  sessionId:string;staffMemberId:string;assignedAt:string;assignedByUserId:string|null;
  assignmentSource:"OPERATOR"|"MIGRATION";changeReason:string|null;updatedAt:string;version:number;
}

export interface PreparedSessionLearningOwnerAssignment {
  owner: SessionLearningOwner;
  statements: D1PreparedStatement[];
}

export class SessionLearningOwnerService{
  private readonly staff:StaffMemberService;
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){
    this.staff=new StaffMemberService(db);
  }
  async get(sessionId:CanonicalId<"session">):Promise<SessionLearningOwner|null>{
    const row=await this.db.prepare(`SELECT * FROM session_learning_owners WHERE session_id=?`).bind(sessionId).first<OwnerRow>();
    return row?mapOwner(row):null;
  }
  async requireForDiary(sessionId:CanonicalId<"session">,staffMemberId:CanonicalId<"staff_member">):Promise<SessionLearningOwner>{
    const owner=await this.get(sessionId);
    if(!owner)notAssigned();
    if(owner.staffMemberId!==staffMemberId)ownerConflict();
    await this.staff.requireStatus(owner.staffMemberId,"active");
    return owner;
  }

  async prepareAssign(context:RequestContext,sessionId:CanonicalId<"session">,input:SessionLearningOwnerCommand):Promise<PreparedSessionLearningOwnerAssignment>{
    const scope="participation.session_learning_owner.assign";
    const prior=await replay<StoredOwner>(this.db,scope,input);
    if(prior)return{owner:fromStored(prior),statements:[]};
    const session=await this.db.prepare(`SELECT status FROM sessions WHERE id=?`).bind(sessionId).first<{status:string}>();
    if(!session)notFound();
    if(session.status==="CANCELLED")ownerConflict("Cancelled Session cannot receive a Learning Owner");
    await this.staff.requireStatus(input.staffMemberId,"active");
    const current=await this.get(sessionId),at=this.clock().toISOString();
    if(!current){
      if(input.expectedVersion!==undefined)stale();
      const result:StoredOwner={sessionId,staffMemberId:input.staffMemberId,assignedAt:at,assignedByUserId:input.actorUserId,assignmentSource:"OPERATOR",changeReason:null,updatedAt:at,version:1};
      return{owner:fromStored(result),statements:[
        this.db.prepare(`INSERT INTO session_learning_owners(session_id,staff_member_id,assigned_at,assigned_by_user_id,assignment_source,last_command_idempotency_key_hash,change_reason,updated_at,version) VALUES(?,?,?,?,'OPERATOR',?,NULL,?,1)`).bind(sessionId,input.staffMemberId,at,input.actorUserId,input.idempotencyKeyHash,at),
        new AuditRepository(this.db).prepareAppend(participationAudit(context,"learning.learning_owner_assigned","session",sessionId,{staffMemberId:input.staffMemberId},at)),
        receipt(this.db,scope,input,sessionId,{...result},at),
      ]};
    }
    if(input.expectedVersion===undefined||current.version!==input.expectedVersion)stale();
    if(current.staffMemberId===input.staffMemberId){
      const result=stored(current);
      return{owner:current,statements:[
        this.db.prepare(`UPDATE session_learning_owners SET last_command_idempotency_key_hash=? WHERE session_id=? AND version=? AND staff_member_id=?`).bind(input.idempotencyKeyHash,sessionId,current.version,current.staffMemberId),
        guardedOwnerReceipt(this.db,scope,input,sessionId,{...result},at,current.version,current.staffMemberId),
      ]};
    }
    const why=reason(input.reason??""),nextVersion=current.version+1;
    const result:StoredOwner={sessionId:current.sessionId,staffMemberId:input.staffMemberId,assignedAt:at,assignedByUserId:input.actorUserId,assignmentSource:"OPERATOR",changeReason:why,updatedAt:at,version:nextVersion};
    const auditEvent=participationAudit(context,"learning.learning_owner_changed","session",current.sessionId,{previousStaffMemberId:current.staffMemberId,staffMemberId:input.staffMemberId,reason:why},at);
    return{owner:fromStored(result),statements:[
      this.db.prepare(`UPDATE session_learning_owners SET staff_member_id=?,assigned_at=?,assigned_by_user_id=?,assignment_source='OPERATOR',last_command_idempotency_key_hash=?,change_reason=?,updated_at=?,version=version+1 WHERE session_id=? AND version=?`).bind(input.staffMemberId,at,input.actorUserId,input.idempotencyKeyHash,why,at,current.sessionId,current.version),
      this.db.prepare(`UPDATE classroom_diaries SET learning_owner_staff_id=?,corrected_at=?,corrected_by_user_id=?,correction_reason=?,updated_at=?,version=version+1 WHERE session_participation_id IN (SELECT id FROM session_participations WHERE session_id=?) AND learning_owner_staff_id<>?`).bind(input.staffMemberId,at,input.actorUserId,why,at,current.sessionId,input.staffMemberId),
      guardedOwnerAudit(this.db,auditEvent,current.sessionId,nextVersion,input.staffMemberId,input.idempotencyKeyHash),
      guardedOwnerReceipt(this.db,scope,input,current.sessionId,{...result},at,nextVersion,input.staffMemberId),
    ]};
  }

  async assign(context:RequestContext,sessionId:CanonicalId<"session">,input:SessionLearningOwnerCommand):Promise<SessionLearningOwner>{
    const scope="participation.session_learning_owner.assign";
    const prior=await replay<StoredOwner>(this.db,scope,input);
    if(prior)return fromStored(prior);
    const session=await this.db.prepare(`SELECT status FROM sessions WHERE id=?`).bind(sessionId).first<{status:string}>();
    if(!session)notFound();
    if(session.status==="CANCELLED")ownerConflict("Cancelled Session cannot receive a Learning Owner");
    await this.staff.requireStatus(input.staffMemberId,"active");
    const current=await this.get(sessionId),at=this.clock().toISOString();
    if(!current)return this.create(context,sessionId,input,at,scope);
    if(input.expectedVersion===undefined||current.version!==input.expectedVersion)stale();
    if(current.staffMemberId===input.staffMemberId)return this.recordNoop(sessionId,current,input,at,scope);
    return this.change(context,current,input,at,scope);
  }
  private async create(context:RequestContext,sessionId:CanonicalId<"session">,input:SessionLearningOwnerCommand,at:string,scope:string):Promise<SessionLearningOwner>{
    if(input.expectedVersion!==undefined)stale();
    const result:StoredOwner={sessionId,staffMemberId:input.staffMemberId,assignedAt:at,assignedByUserId:input.actorUserId,assignmentSource:"OPERATOR",changeReason:null,updatedAt:at,version:1};
    const audit=new AuditRepository(this.db).prepareAppend(participationAudit(context,"learning.learning_owner_assigned","session",sessionId,{staffMemberId:input.staffMemberId},at));
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO session_learning_owners(session_id,staff_member_id,assigned_at,assigned_by_user_id,assignment_source,last_command_idempotency_key_hash,change_reason,updated_at,version) VALUES(?,?,?,?,'OPERATOR',?,NULL,?,1)`).bind(sessionId,input.staffMemberId,at,input.actorUserId,input.idempotencyKeyHash,at),
      audit,receipt(this.db,scope,input,sessionId,{...result},at),
    ]);}catch(error){const raced=await replay<StoredOwner>(this.db,scope,input);if(raced)return fromStored(raced);mapOwnerError(error);}
    return (await this.get(sessionId))!;
  }

  private async recordNoop(sessionId:CanonicalId<"session">,current:SessionLearningOwner,input:SessionLearningOwnerCommand,at:string,scope:string):Promise<SessionLearningOwner>{
    const result=stored(current);
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE session_learning_owners SET last_command_idempotency_key_hash=? WHERE session_id=? AND version=? AND staff_member_id=?`).bind(input.idempotencyKeyHash,sessionId,current.version,current.staffMemberId),
      guardedOwnerReceipt(this.db,scope,input,sessionId,{...result},at,current.version,current.staffMemberId),
    ]);}catch(error){const raced=await replay<StoredOwner>(this.db,scope,input);if(raced)return fromStored(raced);mapOwnerError(error);}
    const marker=await ownerMarker(this.db,sessionId);if(!marker||marker.version!==current.version||marker.staffMemberId!==current.staffMemberId||marker.idempotencyKeyHash!==input.idempotencyKeyHash)stale();
    return current;
  }
  private async change(context:RequestContext,current:SessionLearningOwner,input:SessionLearningOwnerCommand,at:string,scope:string):Promise<SessionLearningOwner>{
    const why=reason(input.reason??""),nextVersion=current.version+1;
    const result:StoredOwner={sessionId:current.sessionId,staffMemberId:input.staffMemberId,assignedAt:at,assignedByUserId:input.actorUserId,assignmentSource:"OPERATOR",changeReason:why,updatedAt:at,version:nextVersion};
    const auditEvent=participationAudit(context,"learning.learning_owner_changed","session",current.sessionId,{previousStaffMemberId:current.staffMemberId,staffMemberId:input.staffMemberId,reason:why},at);
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE session_learning_owners SET staff_member_id=?,assigned_at=?,assigned_by_user_id=?,assignment_source='OPERATOR',last_command_idempotency_key_hash=?,change_reason=?,updated_at=?,version=version+1 WHERE session_id=? AND version=?`).bind(input.staffMemberId,at,input.actorUserId,input.idempotencyKeyHash,why,at,current.sessionId,current.version),
      this.db.prepare(`UPDATE classroom_diaries SET learning_owner_staff_id=?,corrected_at=?,corrected_by_user_id=?,correction_reason=?,updated_at=?,version=version+1 WHERE session_participation_id IN (SELECT id FROM session_participations WHERE session_id=?) AND learning_owner_staff_id<>?`).bind(input.staffMemberId,at,input.actorUserId,why,at,current.sessionId,input.staffMemberId),
      guardedOwnerAudit(this.db,auditEvent,current.sessionId,nextVersion,input.staffMemberId,input.idempotencyKeyHash),guardedOwnerReceipt(this.db,scope,input,current.sessionId,{...result},at,nextVersion,input.staffMemberId),
    ]);}catch(error){const raced=await replay<StoredOwner>(this.db,scope,input);if(raced)return fromStored(raced);mapOwnerError(error);}
    const updated=await this.get(current.sessionId),marker=await ownerMarker(this.db,current.sessionId);
    if(!updated||updated.version!==nextVersion||updated.staffMemberId!==input.staffMemberId||!marker||marker.idempotencyKeyHash!==input.idempotencyKeyHash)stale();
    return updated;
  }
}
interface OwnerMarker{version:number;staffMemberId:CanonicalId<"staff_member">;idempotencyKeyHash:string|null}
async function ownerMarker(db:D1Database,sessionId:CanonicalId<"session">):Promise<OwnerMarker|null>{const row=await db.prepare(`SELECT version,staff_member_id,last_command_idempotency_key_hash FROM session_learning_owners WHERE session_id=?`).bind(sessionId).first<{version:number;staff_member_id:string;last_command_idempotency_key_hash:string|null}>();return row?{version:row.version,staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),idempotencyKeyHash:row.last_command_idempotency_key_hash}:null;}
function guardedOwnerReceipt(db:D1Database,scope:string,input:{idempotencyKeyHash:string;requestFingerprint:string},sessionId:CanonicalId<"session">,result:Record<string,unknown>,at:string,version:number,staffMemberId:CanonicalId<"staff_member">):D1PreparedStatement{return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM session_learning_owners WHERE session_id=? AND version=? AND staff_member_id=? AND last_command_idempotency_key_hash=?)`).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,sessionId,JSON.stringify(result),at,sessionId,version,staffMemberId,input.idempotencyKeyHash);}
function guardedOwnerAudit(db:D1Database,event:ReturnType<typeof participationAudit>,sessionId:CanonicalId<"session">,version:number,staffMemberId:CanonicalId<"staff_member">,idempotencyKeyHash:string):D1PreparedStatement{return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM session_learning_owners WHERE session_id=? AND version=? AND staff_member_id=? AND last_command_idempotency_key_hash=?)`).bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,sessionId,version,staffMemberId,idempotencyKeyHash);}
function mapOwner(row:OwnerRow):SessionLearningOwner{return{sessionId:parseCanonicalId<"session">(row.session_id),staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),assignedAt:row.assigned_at,assignedByUserId:row.assigned_by_user_id?parseCanonicalId<"access_user">(row.assigned_by_user_id):null,assignmentSource:row.assignment_source,changeReason:row.change_reason,updatedAt:row.updated_at,version:row.version};}
function stored(value:SessionLearningOwner):StoredOwner{return{sessionId:value.sessionId,staffMemberId:value.staffMemberId,assignedAt:value.assignedAt,assignedByUserId:value.assignedByUserId,assignmentSource:value.assignmentSource,changeReason:value.changeReason,updatedAt:value.updatedAt,version:value.version};}
function fromStored(value:StoredOwner):SessionLearningOwner{return{sessionId:parseCanonicalId<"session">(value.sessionId),staffMemberId:parseCanonicalId<"staff_member">(value.staffMemberId),assignedAt:value.assignedAt,assignedByUserId:value.assignedByUserId?parseCanonicalId<"access_user">(value.assignedByUserId):null,assignmentSource:value.assignmentSource,changeReason:value.changeReason,updatedAt:value.updatedAt,version:value.version};}
function notAssigned():never{throw new DomainError({code:ErrorCode.LearningOwnerNotAssigned,message:"Session Learning Owner is not assigned",category:"conflict",httpStatus:409});}
function ownerConflict(message="Classroom Diary Learning Owner does not match the Session Learning Owner"):never{throw new DomainError({code:ErrorCode.LearningOwnerConflict,message,category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.LearningOwnerStaleVersion,message:"Session Learning Owner version is stale",category:"conflict",httpStatus:409});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"Session was not found",category:"not_found",httpStatus:404});}
function mapOwnerError(error:unknown):never{const text=String(error);if(text.includes("UNIQUE constraint failed: session_learning_owners.session_id"))ownerConflict("Session Learning Owner already exists");if(text.includes("SESSION_LEARNING_OWNER_IMMUTABLE"))ownerConflict("Session Learning Owner cannot be deleted");if(text.includes("DIARY_LEARNING_OWNER_MISMATCH"))ownerConflict();throw error;}
