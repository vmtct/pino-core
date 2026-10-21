
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import type {AccessPrincipal} from "../../access-control/domain/types";
import type {InternalTrainingAuthorizer} from "./internal-training-service";
import type {TrainingCatalogV5Replay,V5TrainingModuleId,TrainingCatalogV5Query,TrainingCatalogV5Page,TrainingCatalogV5Item} from "../domain/training-catalog-v5";

type RegistrationId=CanonicalId<"workforce_training_v5_registration">;
type StaffId=CanonicalId<"staff_member">;
type Status="REQUESTED"|"ACCEPTED"|"IN_TRAINING"|"COMPLETED"|"CANCELLED";
interface RegistrationRow { id:string;module_id:string;staff_member_id:string;status:Status;requested_at:string;
  cancelled_at:string|null;completed_at:string|null;revision:number;updated_at:string; }
interface ReplayRow {request_fingerprint:string;action:"REGISTER"|"CANCEL";registration_id:string}
export interface TrainingRegistrationV5 {id:RegistrationId;moduleId:V5TrainingModuleId;staffMemberId:StaffId;
  status:Status;requestedAt:string;cancelledAt:string|null;completedAt:string|null;revision:number;updatedAt:string;}
export interface TrainingEligibilityV5 {moduleId:V5TrainingModuleId;eligible:boolean;confirmedHours:number;requiredHours:number;
  missingHours:number;missingPrerequisiteModuleIds:V5TrainingModuleId[];
  reason:"READY"|"INACTIVE"|"INSUFFICIENT_HOURS"|"MISSING_PREREQUISITES";}

export class TrainingRegisterV5Service {
  constructor(private readonly db:D1Database, private readonly auth:InternalTrainingAuthorizer,
    private readonly clock:()=>Date=()=>new Date()) {}


  async listCatalogSelf(principal:AccessPrincipal,input:TrainingCatalogV5Query={}):Promise<TrainingCatalogV5Page> {
    await this.requireSelf(principal,"workforce.training.view_self");
    const limit=bounded(input.limit??10,1,100),offset=bounded(input.offset??0,0,1_000_000);
    const clauses=["c.deleted_at IS NULL","c.active=1"],args:unknown[]=[];
    if(input.popularOnly)clauses.push("c.popular=1");
    if(input.path){
      if(typeof input.path!=="string"||input.path.length>80)invalid("Invalid Training path");
      clauses.push("c.path=?");args.push(input.path);
    }
    if(input.query){
      if(typeof input.query!=="string"||input.query.length>160)invalid("Invalid Training query");
      clauses.push("(LOWER(c.code) LIKE ? OR LOWER(c.title) LIKE ?)");
      const escaped="%"+input.query.toLowerCase().replace(/[\\%_]/g,"\\$&")+"%";
      args.push(escaped,escaped);
    }
    const where=clauses.join(" AND ");
    const [rows,total]=await Promise.all([
      this.db.prepare(`SELECT module_id,code,title,summary,description,path,track,popular,popularity_rank,
        min_hours,guide_url,active,revision,created_at,updated_at
        FROM workforce_training_catalog_v5 c WHERE ${where}
        ORDER BY popularity_rank,code COLLATE NOCASE,module_id LIMIT ? OFFSET ?`)
        .bind(...args,limit,offset).all<{
          module_id:string;code:string;title:string;summary:string;description:string;
          path:string;track:string;popular:number;popularity_rank:number;min_hours:number;
          guide_url:string|null;active:number;revision:number;created_at:string;updated_at:string;
        }>(),
      this.db.prepare(`SELECT COUNT(*) total FROM workforce_training_catalog_v5 c WHERE ${where}`)
        .bind(...args).first<{total:number}>(),
    ]);
    const items:TrainingCatalogV5Item[]=[];
    for(const row of rows.results) {
      const prereqs=await this.db.prepare(`SELECT prerequisite_module_id FROM workforce_training_catalog_v5_prerequisites
        WHERE module_id=? ORDER BY prerequisite_module_id`)
        .bind(row.module_id).all<{prerequisite_module_id:string}>();
      items.push({moduleId:parseCanonicalId<"workforce_training_module">(row.module_id),
        code:row.code,title:row.title,summary:row.summary,description:row.description,
        path:row.path,track:row.track,popular:row.popular===1,popularityRank:row.popularity_rank,
        minHours:row.min_hours,guideUrl:row.guide_url,active:row.active===1,revision:row.revision,
        prerequisiteModuleIds:prereqs.results.map(x=>parseCanonicalId<"workforce_training_module">(x.prerequisite_module_id)),
        createdAt:row.created_at,updatedAt:row.updated_at});
    }
    return {items,total:Number(total?.total??0),limit,offset};
  }
  async listSelf(principal:AccessPrincipal):Promise<TrainingRegistrationV5[]> {
    const staff=await this.requireSelf(principal,"workforce.training.view_self");
    const rows=await this.db.prepare(`SELECT id,module_id,staff_member_id,status,requested_at,cancelled_at,completed_at,revision,updated_at
      FROM workforce_training_registrations_v5 WHERE staff_member_id=? ORDER BY requested_at DESC,id DESC LIMIT 100`)
      .bind(staff).all<RegistrationRow>();
    return rows.results.map(mapRow);
  }
  async listForBo(principal:AccessPrincipal,limit=50,offset=0):Promise<{items:TrainingRegistrationV5[];total:number;limit:number;offset:number}> {
    await this.auth.authorize(principal,"workforce.training.view",{});
    const take=bounded(limit,1,100),skip=bounded(offset,0,1_000_000);
    const [rows,total]=await Promise.all([
      this.db.prepare(`SELECT id,module_id,staff_member_id,status,requested_at,cancelled_at,completed_at,revision,updated_at
        FROM workforce_training_registrations_v5 ORDER BY requested_at DESC,id DESC LIMIT ? OFFSET ?`)
        .bind(take,skip).all<RegistrationRow>(),
      this.db.prepare("SELECT COUNT(*) total FROM workforce_training_registrations_v5").first<{total:number}>(),
    ]);
    return {items:rows.results.map(mapRow),total:Number(total?.total??0),limit:take,offset:skip};
  }
  async eligibility(principal:AccessPrincipal,moduleId:V5TrainingModuleId):Promise<TrainingEligibilityV5> {
    const staff=await this.requireSelf(principal,"workforce.training.view_self");
    return this.getEligibility(staff,moduleId);
  }
  async register(context:RequestContext,principal:AccessPrincipal,
    input:{moduleId:V5TrainingModuleId;replay:TrainingCatalogV5Replay}):Promise<TrainingRegistrationV5> {
    const staff=await this.requireSelf(principal,"workforce.training.progress_self");
    validReplay(input.replay);
    const previous=await this.replay(input.replay,"REGISTER");
    if(previous)return this.requireOwn(staff,parseCanonicalId<"workforce_training_v5_registration">(previous.registration_id));
    const gate=await this.getEligibility(staff,input.moduleId);
    if(!gate.eligible) conflict("Training eligibility failed: "+gate.reason);
    const dup=await this.db.prepare("SELECT id FROM workforce_training_registrations_v5 WHERE staff_member_id=? AND module_id=? AND status<>'CANCELLED'")
      .bind(staff,input.moduleId).first<{id:string}>();
    if(dup)conflict("Training already registered");
    const id=createCanonicalId<"workforce_training_v5_registration">(),now=this.clock().toISOString();
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_V5_REGISTERED","workforce_training_v5_registration",
      id,{moduleId:input.moduleId,staffMemberId:staff},{type:"user",id:principal.userId},now);
    // Atomic revalidation of active module and every prerequisite. Settlement snapshots
    // are immutable; no Staff/client-supplied minutes can affect eligibility.
    const insert=this.db.prepare(`INSERT INTO workforce_training_registrations_v5
      (id,staff_member_id,module_id,status,requested_at,requested_by_user_id,revision,mutation_id,updated_at)
      SELECT ?,?,c.module_id,'REQUESTED',?,?,1,?,? FROM workforce_training_catalog_v5 c
      WHERE c.module_id=? AND c.active=1 AND c.deleted_at IS NULL AND c.min_hours<=?
      AND EXISTS(SELECT 1 FROM workforce_staff_members s WHERE s.id=? AND s.status='active')
      AND NOT EXISTS(SELECT 1 FROM workforce_training_catalog_v5_prerequisites p
        WHERE p.module_id=c.module_id AND NOT (
          EXISTS(SELECT 1 FROM workforce_training_registrations_v5 r
            WHERE r.staff_member_id=? AND r.module_id=p.prerequisite_module_id AND r.status='COMPLETED')
          OR EXISTS(SELECT 1 FROM workforce_staff_qualifications q
            JOIN workforce_training_assignments a ON a.id=q.source_assignment_id
            JOIN workforce_training_module_versions v ON v.id=a.module_version_id
            WHERE q.staff_member_id=? AND v.module_id=p.prerequisite_module_id
              AND q.status='ACTIVE' AND (q.expires_at IS NULL OR q.expires_at>?))
        ))`).bind(id,staff,now,principal.userId,id,now,input.moduleId,gate.confirmedHours,staff,staff,staff,now);
    const receipts=[
      this.db.prepare(`INSERT INTO workforce_training_v5_registration_replay
        (idempotency_key_hash,request_fingerprint,action,registration_id,created_at)
        SELECT ?,?,'REGISTER',?,? WHERE EXISTS(SELECT 1 FROM workforce_training_registrations_v5 WHERE id=?)`)
        .bind(input.replay.idempotencyKeyHash,input.replay.requestFingerprint,id,now,id),
      conditionalAudit(this.db,event,id),
    ];
    try{
      const res=await new D1AtomicWriter(this.db).commit([insert,...receipts]);
      if(Number(res[0]?.meta.changes??0)!==1)conflict("Training eligibility changed during registration");
    }catch(error){
      if(error instanceof DomainError)throw error;
      const previous=await this.replay(input.replay,"REGISTER");
      if(previous)return this.requireOwn(staff,parseCanonicalId<"workforce_training_v5_registration">(previous.registration_id));
      failure(error);
    }
    return this.requireOwn(staff,id);
  }
  async cancel(context:RequestContext,principal:AccessPrincipal,id:RegistrationId,
    input:{expectedRevision:number;replay:TrainingCatalogV5Replay}):Promise<TrainingRegistrationV5> {
    const staff=await this.requireSelf(principal,"workforce.training.progress_self");
    validReplay(input.replay);
    const receipt=await this.replay(input.replay,"CANCEL");
    if(receipt){
      if(receipt.registration_id!==id)conflict("Replay target mismatch");
      return this.requireOwn(staff,id);
    }
    const record=await this.requireOwn(staff,id),rev=bounded(input.expectedRevision,1,Number.MAX_SAFE_INTEGER);
    if(record.revision!==rev)conflict("Stale registration revision");
    if(record.status!=="REQUESTED"&&record.status!=="ACCEPTED")conflict("Cannot cancel after Training starts");
    const now=this.clock().toISOString(),mutation=createCanonicalId<"workforce_training_v5_mutation">();
    const event=createAuditEvent(context,"WORKFORCE_TRAINING_V5_CANCELLED","workforce_training_v5_registration",
      id,{moduleId:record.moduleId,staffMemberId:staff},{type:"user",id:principal.userId},now);
    const update=this.db.prepare(`UPDATE workforce_training_registrations_v5
      SET status='CANCELLED',cancelled_at=?,cancelled_by_user_id=?,revision=revision+1,mutation_id=?,updated_at=?
      WHERE id=? AND staff_member_id=? AND revision=? AND status IN ('REQUESTED','ACCEPTED')`)
      .bind(now,principal.userId,mutation,now,id,staff,rev);
    const condition="EXISTS(SELECT 1 FROM workforce_training_registrations_v5 WHERE id=? AND mutation_id=?)";
    try {
      const res=await new D1AtomicWriter(this.db).commit([
        update,
        this.db.prepare(`INSERT INTO workforce_training_v5_registration_replay
          (idempotency_key_hash,request_fingerprint,action,registration_id,created_at)
          SELECT ?,?,'CANCEL',?,? WHERE ${condition}`)
          .bind(input.replay.idempotencyKeyHash,input.replay.requestFingerprint,id,now,id,mutation),
        conditionalAudit(this.db,event,id,mutation),
      ]);
      if(Number(res[0]?.meta.changes??0)!==1)conflict("Registration changed during cancellation");
    }catch(error){
      if(error instanceof DomainError)throw error;
      const receipt=await this.replay(input.replay,"CANCEL");
      if(receipt?.registration_id===id)return this.requireOwn(staff,id);
      failure(error);
    }
    return this.requireOwn(staff,id);
  }
  private async getEligibility(staff:StaffId,id:V5TrainingModuleId):Promise<TrainingEligibilityV5> {
    const c=await this.db.prepare(`SELECT min_hours,active,deleted_at FROM workforce_training_catalog_v5 WHERE module_id=?`)
      .bind(id).first<{min_hours:number;active:number;deleted_at:string|null}>();
    if(!c)notFound();
    const minutes=await this.confirmedMinutes(staff),missing:V5TrainingModuleId[]=[];
    const prerequisites=await this.db.prepare(
      "SELECT prerequisite_module_id FROM workforce_training_catalog_v5_prerequisites WHERE module_id=? ORDER BY prerequisite_module_id")
      .bind(id).all<{prerequisite_module_id:string}>();
    for(const prerequisite of prerequisites.results){
      const related=parseCanonicalId<"workforce_training_module">(prerequisite.prerequisite_module_id);
      const completed=await this.db.prepare(`SELECT 1 ok WHERE EXISTS(
        SELECT 1 FROM workforce_training_registrations_v5 r WHERE r.staff_member_id=? AND r.module_id=? AND r.status='COMPLETED')
        OR EXISTS(SELECT 1 FROM workforce_staff_qualifications q
          JOIN workforce_training_assignments a ON a.id=q.source_assignment_id
          JOIN workforce_training_module_versions v ON v.id=a.module_version_id
          WHERE q.staff_member_id=? AND v.module_id=? AND q.status='ACTIVE'
            AND (q.expires_at IS NULL OR q.expires_at>?))`)
        .bind(staff,related,staff,related,this.clock().toISOString()).first<{ok:number}>();
      if(!completed)missing.push(related);
    }
    const hours=minutes/60,reason:TrainingEligibilityV5["reason"]=c.active!==1||c.deleted_at?"INACTIVE":
      hours<c.min_hours?"INSUFFICIENT_HOURS":missing.length?"MISSING_PREREQUISITES":"READY";
    return {moduleId:id,eligible:reason==="READY",confirmedHours:hours,requiredHours:c.min_hours,
      missingHours:Math.max(0,c.min_hours-hours),missingPrerequisiteModuleIds:missing,reason};
  }
  private async confirmedMinutes(staff:StaffId):Promise<number> {
    // Finalized per-Staff PayrollSettlement has an immutable source snapshot.
    // Only READY days with verified paidMinutes count. No draft or raw attendance.
    const rows=await this.db.prepare("SELECT snapshot_json FROM payroll_staff_settlements WHERE staff_member_id=? AND status='FINALIZED'")
      .bind(staff).all<{snapshot_json:string}>();
    let total=0;
    for(const row of rows.results){
      let data:{days?:{status?:string;paidMinutes?:number|null}[]};
      try{data=JSON.parse(row.snapshot_json) as typeof data;}catch{conflict("Invalid immutable payroll snapshot");}
      if(!Array.isArray(data.days))conflict("Invalid finalized work-hours source");
      for(const day of data.days)
        if(day.status==="READY"&&typeof day.paidMinutes==="number"&&Number.isSafeInteger(day.paidMinutes)&&day.paidMinutes>=0){
          total+=day.paidMinutes;
          if(!Number.isSafeInteger(total))conflict("Verified work hours overflow");
        }
    }
    return total;
  }
  private async requireSelf(principal:AccessPrincipal,permission:string):Promise<StaffId>{
    const staff=principal.staffMemberId;
    if(!staff)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Active Staff link required",category:"forbidden",httpStatus:403});
    await this.auth.authorize(principal,permission,{targetStaffMemberId:staff});
    const row=await this.db.prepare("SELECT status FROM workforce_staff_members WHERE id=?").bind(staff).first<{status:string}>();
    if(row?.status!=="active")throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Active Staff required",category:"forbidden",httpStatus:403});
    return staff;
  }
  private async requireOwn(staff:StaffId,id:RegistrationId):Promise<TrainingRegistrationV5>{
    const row=await this.db.prepare(`SELECT id,module_id,staff_member_id,status,requested_at,cancelled_at,completed_at,revision,updated_at
      FROM workforce_training_registrations_v5 WHERE staff_member_id=? AND id=?`)
      .bind(staff,id).first<RegistrationRow>();
    if(!row)notFound();
    return mapRow(row);
  }
  private async replay(r:TrainingCatalogV5Replay,action:"REGISTER"|"CANCEL"):Promise<ReplayRow|null>{
    const row=await this.db.prepare(`SELECT request_fingerprint,action,registration_id
      FROM workforce_training_v5_registration_replay WHERE idempotency_key_hash=?`)
      .bind(r.idempotencyKeyHash).first<ReplayRow>();
    if(row&&(row.request_fingerprint!==r.requestFingerprint||row.action!==action))conflict("Idempotency key reused for another command");
    return row;
  }
}
function mapRow(row:RegistrationRow):TrainingRegistrationV5 {
  return {id:parseCanonicalId<"workforce_training_v5_registration">(row.id),
    moduleId:parseCanonicalId<"workforce_training_module">(row.module_id),
    staffMemberId:parseCanonicalId<"staff_member">(row.staff_member_id),
    status:row.status,requestedAt:row.requested_at,cancelledAt:row.cancelled_at,
    completedAt:row.completed_at,revision:row.revision,updatedAt:row.updated_at};
}
function conditionalAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>,id:string,mutation?:string):D1PreparedStatement{
  const extra=mutation?" AND mutation_id=?":"";
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workforce_training_registrations_v5 WHERE id=?${extra})`)
    .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,
      event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,
      ...(mutation?[id,mutation]:[id]));
}
function bounded(n:number,min:number,max:number):number{
  if(!Number.isSafeInteger(n)||n<min||n>max)invalid("Invalid revision or pagination");
  return n;
}
function validReplay(r:TrainingCatalogV5Replay) {
  if(!r||!/^[0-9a-f]{64}$/.test(r.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(r.requestFingerprint))
    invalid("Invalid command replay evidence");
}
function invalid(message:string):never {throw new DomainError({code:ErrorCode.WorkforceTrainingInvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never {throw new DomainError({code:ErrorCode.WorkforceTrainingConflict,message,category:"conflict",httpStatus:409});}
function notFound():never {throw new DomainError({code:ErrorCode.WorkforceTrainingNotFound,message:"Registration/Training not found",category:"not_found",httpStatus:404});}
function failure(cause:unknown):never {
  if(/UNIQUE|constraint|FOREIGN KEY/i.test(String(cause)))conflict("Concurrent or duplicate Training request");
  throw new DomainError({code:ErrorCode.Internal,message:"Training registration write failed",category:"internal",httpStatus:500,cause});
}
