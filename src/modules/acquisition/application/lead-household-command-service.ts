/** PAP-2287 PLT-LEAD: repeatable authorized atomic household commands. */
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { expectedLeadVersion, leadContactDeclaration, leadMemberDeclaration, leadRelationshipInput } from "../domain/lead-household";
import { leadAggregateScopeSql, type LeadReadScope } from "./lead-household-read-service";

interface ContactResult {leadId:string;version:number}
interface MemberResult extends ContactResult {memberId:string|null}
interface Receipt {fingerprint:string;result_json:string}
function invalid():never {throw new DomainError({code:ErrorCode.AcquisitionInvalidInput,message:"Invalid Lead command",category:"validation",httpStatus:400});}
function missing():never {throw new DomainError({code:ErrorCode.NotFound,message:"Lead not found",category:"not_found",httpStatus:404});}
function conflict():never {throw new DomainError({code:ErrorCode.Conflict,message:"Lead changed or contact unavailable; reload before retrying",category:"conflict",httpStatus:409});}
function replayConflict():never {throw new DomainError({code:ErrorCode.AcquisitionReplayConflict,message:"Idempotency key reused with different input",category:"conflict",httpStatus:409});}
function actorId(context:RequestContext):string {
  if(context.actor?.actorType!=="user"||context.actor.support||!isCanonicalId(context.actor.actorId)) throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Authenticated acquisition operator required",category:"forbidden",httpStatus:403});
  return context.actor.actorId;
}
export class LeadHouseholdCommandService {
  constructor(private readonly db:D1Database,private readonly fingerprintSecret:string,private readonly clock:()=>Date=()=>new Date()) {
    if(new TextEncoder().encode(fingerprintSecret).length<32)throw new Error("Lead command key unavailable");
  }
  private async hmac(value:unknown):Promise<string>{
    const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(this.fingerprintSecret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const bytes=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(JSON.stringify(["pino.lead.command.v1",value])));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  }
  private async current(scope:LeadReadScope,id:string){
    const access=leadAggregateScopeSql(scope);
    const row=await this.db.prepare(`SELECT l.version,l.status FROM acquisition_leads l WHERE l.id=? AND ${access.sql}`).bind(id,...access.args).first<{version:number;status:string}>();
    return row??missing();
  }
  private async receipt<T extends ContactResult=ContactResult>(scope:LeadReadScope,id:string,actor:string,key:string,fingerprint:string,operation="CONTACT_UPDATE"):Promise<T|null>{
    const access=leadAggregateScopeSql(scope);
    // Authorize the aggregate in the same statement as receipt lookup.
    const row=await this.db.prepare(`SELECT r.fingerprint,r.result_json FROM acquisition_lead_command_receipts r JOIN acquisition_leads l ON l.id=r.lead_id WHERE r.lead_id=? AND r.actor_id=? AND r.operation=? AND r.key_hash=? AND ${access.sql}`).bind(id,actor,operation,key,...access.args).first<Receipt>();
    if(!row)return null;
    if(row.fingerprint!==fingerprint)replayConflict();
    return JSON.parse(row.result_json) as T;
  }
  async updateContact(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;contact:unknown;idempotencyKey:string}):Promise<ContactResult>{
    const actor=actorId(context);
    if(!isCanonicalId(id)||typeof input.idempotencyKey!=="string"||!input.idempotencyKey.trim()||input.idempotencyKey.length>256)invalid();
    const version=expectedLeadVersion(input.expectedVersion);
    const contact=leadContactDeclaration(input.contact);
    const key=await this.hmac(["key",input.idempotencyKey.trim()]);
    const fingerprint=await this.hmac(["contact",id,version,contact]);
    const prior=await this.receipt(scope,id,actor,key,fingerprint);
    if(prior)return prior;
    const current=await this.current(scope,id);
    if(current.version!==version||current.status!=="ACTIVE")conflict();
    const at=this.clock().toISOString();
    const receiptId=createCanonicalId();
    const result={leadId:id,version:version+1};
    const access=leadAggregateScopeSql(scope);
    const audit=createAuditEvent(context,"ACQUISITION_LEAD_CONTACT_UPDATED","acquisition_lead",parseCanonicalId(id),{version:result.version},undefined,at);
    const writes=await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT OR IGNORE INTO acquisition_lead_command_receipts(id,lead_id,actor_id,operation,key_hash,fingerprint,result_json,completed_at)
        SELECT ?,l.id,?,'CONTACT_UPDATE',?,?,?,? FROM acquisition_leads l WHERE l.id=? AND l.version=? AND l.status='ACTIVE' AND ${access.sql}
        AND NOT EXISTS(SELECT 1 FROM acquisition_leads x WHERE x.contact_type='PHONE' AND x.normalized_contact_value=? AND x.id<>l.id)`).bind(receiptId,actor,key,fingerprint,JSON.stringify(result),at,id,version,...access.args,contact.phone),
      this.db.prepare("UPDATE acquisition_leads SET normalized_contact_value=?,contact_display_name=?,updated_at=?,updated_by=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(contact.phone,contact.contactDisplayName,at,actor,id,version,receiptId),
      this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(audit.id,audit.occurredAt,audit.requestId,audit.actorType,audit.actorId,audit.action,audit.subjectType,audit.subjectId,audit.outcome,audit.environment,JSON.stringify({version:result.version}),audit.schemaVersion,receiptId),
    ]);
    if(writes[0]?.meta.changes===1){
      if(writes[1]?.meta.changes!==1||writes[2]?.meta.changes!==1)throw new Error("Lead atomic invariant failed");
      return result;
    }
    const raced=await this.receipt(scope,id,actor,key,fingerprint);
    if(raced)return raced;
    await this.current(scope,id);
    return conflict();
  }
  private async mutateMember(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;idempotencyKey:string},operation:string,payload:unknown,memberId:string|null,guard:string,guardArgs:unknown[],child:(receiptId:string,actor:string,at:string)=>D1PreparedStatement|null):Promise<MemberResult>{
    const actor=actorId(context);
    if(!isCanonicalId(id)||typeof input.idempotencyKey!=="string"||!input.idempotencyKey.trim()||input.idempotencyKey.length>256)invalid();
    const version=expectedLeadVersion(input.expectedVersion);
    const key=await this.hmac(["key",input.idempotencyKey.trim()]);
    const fingerprint=await this.hmac([operation,id,version,payload]);
    const prior=await this.receipt<MemberResult>(scope,id,actor,key,fingerprint,operation);
    if(prior)return prior;
    const current=await this.current(scope,id);
    if(current.status!=="ACTIVE"||current.version!==version)conflict();
    const access=leadAggregateScopeSql(scope);
    const at=this.clock().toISOString(), receiptId=createCanonicalId();
    const result={leadId:id,memberId,version:version+1};
    const audit=createAuditEvent(context,"ACQUISITION_LEAD_"+operation,"acquisition_lead",parseCanonicalId(id),{version:result.version,memberId},undefined,at);
    const statements=[
      this.db.prepare(`INSERT OR IGNORE INTO acquisition_lead_command_receipts(id,lead_id,actor_id,operation,key_hash,fingerprint,result_json,completed_at)
        SELECT ?,l.id,?,?,?,?,?,? FROM acquisition_leads l WHERE l.id=? AND l.version=? AND l.status='ACTIVE' AND ${access.sql} AND (${guard})`).bind(receiptId,actor,operation,key,fingerprint,JSON.stringify(result),at,id,version,...access.args,...guardArgs),
    ];
    const write=child(receiptId,actor,at);
    if(write)statements.push(write);
    statements.push(this.db.prepare("UPDATE acquisition_leads SET updated_at=?,updated_by=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(at,actor,id,version,receiptId));
    statements.push(this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(audit.id,audit.occurredAt,audit.requestId,audit.actorType,audit.actorId,audit.action,audit.subjectType,audit.subjectId,audit.outcome,audit.environment,JSON.stringify({version:result.version,memberId}),audit.schemaVersion,receiptId));
    const writes=await new D1AtomicWriter(this.db).commit(statements);
    if(writes[0]?.meta.changes===1){
      if(writes.some(r=>r.meta.changes!==1))throw new Error("Lead member atomic invariant failed");
      return result;
    }
    const raced=await this.receipt<MemberResult>(scope,id,actor,key,fingerprint,operation);
    if(raced)return raced;
    await this.current(scope,id);
    return conflict();
  }
  async addMember(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;idempotencyKey:string;member:unknown}){
    const m=leadMemberDeclaration(input.member,this.clock());
    const memberId=createCanonicalId();
    const normalized={...m,ageObservedAt:null};
    return this.mutateMember(context,scope,id,input,"MEMBER_CREATED",normalized,memberId,"1=1",[],(receipt,actor,at)=>
      this.db.prepare("INSERT INTO acquisition_lead_members(id,lead_id,display_name,intended_roles_json,gender,birth_precision,birth_year,birth_month,birth_day,reported_age,age_observed_at,interest_program,interest_path,created_at,created_by,updated_at,updated_by) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)")
        .bind(memberId,id,m.displayName,JSON.stringify(m.intendedRoles),m.gender,m.birthPrecision,m.birthYear,m.birthMonth,m.birthDay,m.reportedAge,m.ageObservedAt,m.interestProgram,m.interestPath,at,actor,at,actor,receipt));
  }
  async updateMember(context:RequestContext,scope:LeadReadScope,id:string,memberId:string,input:{expectedVersion:unknown;idempotencyKey:string;member:unknown}){
    if(!isCanonicalId(memberId))invalid();
    const m=leadMemberDeclaration(input.member,this.clock());
    return this.mutateMember(context,scope,id,input,"MEMBER_UPDATED",[memberId,{...m,ageObservedAt:null}],memberId,"EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.id=? AND m.status='ACTIVE')",[memberId],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_members SET display_name=?,intended_roles_json=?,gender=?,birth_precision=?,birth_year=?,birth_month=?,birth_day=?,reported_age=?,age_observed_at=?,interest_program=?,interest_path=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status='ACTIVE' AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)")
        .bind(m.displayName,JSON.stringify(m.intendedRoles),m.gender,m.birthPrecision,m.birthYear,m.birthMonth,m.birthDay,m.reportedAge,m.ageObservedAt,m.interestProgram,m.interestPath,at,actor,id,memberId,receipt));
  }
  async setPrimaryMember(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;idempotencyKey:string;memberId:string|null}){
    const memberId=input.memberId;
    if(memberId!==null&&!isCanonicalId(memberId))invalid();
    return this.mutateMember(context,scope,id,input,"PRIMARY_MEMBER_UPDATED",memberId,memberId,"(? IS NULL OR EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.id=? AND m.status='ACTIVE'))",[memberId,memberId],receipt=>
      this.db.prepare("UPDATE acquisition_leads SET primary_contact_member_id=? WHERE id=? AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(memberId,id,receipt));
  }
  async retireMember(context:RequestContext,scope:LeadReadScope,id:string,memberId:string,input:{expectedVersion:unknown;idempotencyKey:string}){
    if(!isCanonicalId(memberId))invalid();
    return this.mutateMember(context,scope,id,input,"MEMBER_RETIRED",memberId,memberId,
      "EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.id=? AND m.status='ACTIVE') AND (l.primary_contact_member_id IS NULL OR l.primary_contact_member_id<>?) AND NOT EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.status<>'RETIRED' AND (r.from_member_id=? OR r.to_member_id=?))",[memberId,memberId,memberId,memberId],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_members SET status='RETIRED',retired_at=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status='ACTIVE' AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(at,at,actor,id,memberId,receipt));
  }

  async addRelationship(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;idempotencyKey:string;relationship:unknown}){
    const r=leadRelationshipInput(input.relationship);
    const relationId=createCanonicalId();
    const endpoints="(SELECT count(*) FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.status='ACTIVE' AND m.id IN (?,?))=2";
    const duplicate="NOT EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.from_member_id=? AND r.to_member_id=? AND r.relation_label=? AND r.status<>'RETIRED')";
    return this.mutateMember(context,scope,id,input,"RELATIONSHIP_CREATED",r,relationId,endpoints+" AND "+duplicate,[r.fromMemberId,r.toMemberId,r.fromMemberId,r.toMemberId,r.relationLabel],(receipt,actor,at)=>
      this.db.prepare("INSERT INTO acquisition_lead_relationship_intents(id,lead_id,from_member_id,to_member_id,relation_label,status,created_at,created_by,updated_at,updated_by) SELECT ?,?,?,?,?, 'DECLARED',?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(relationId,id,r.fromMemberId,r.toMemberId,r.relationLabel,at,actor,at,actor,receipt));
  }
  async updateRelationship(context:RequestContext,scope:LeadReadScope,id:string,relationId:string,input:{expectedVersion:unknown;idempotencyKey:string;relationship:unknown}){
    if(!isCanonicalId(relationId))invalid();
    const r=leadRelationshipInput(input.relationship);
    const guard="EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.id=? AND r.status='DECLARED') AND (SELECT count(*) FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.status='ACTIVE' AND m.id IN (?,?))=2 AND NOT EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.id<>? AND r.from_member_id=? AND r.to_member_id=? AND r.relation_label=? AND r.status<>'RETIRED')";
    return this.mutateMember(context,scope,id,input,"RELATIONSHIP_UPDATED",[relationId,r],relationId,guard,[relationId,r.fromMemberId,r.toMemberId,relationId,r.fromMemberId,r.toMemberId,r.relationLabel],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_relationship_intents SET from_member_id=?,to_member_id=?,relation_label=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status='DECLARED' AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(r.fromMemberId,r.toMemberId,r.relationLabel,at,actor,id,relationId,receipt));
  }
  async confirmRelationship(context:RequestContext,scope:LeadReadScope,id:string,relationId:string,input:{expectedVersion:unknown;idempotencyKey:string}){
    if(!isCanonicalId(relationId))invalid();
    const guard="EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r JOIN acquisition_lead_members a ON a.id=r.from_member_id AND a.lead_id=r.lead_id JOIN acquisition_lead_members b ON b.id=r.to_member_id AND b.lead_id=r.lead_id WHERE r.lead_id=l.id AND r.id=? AND r.status='DECLARED' AND a.status='ACTIVE' AND b.status='ACTIVE')";
    return this.mutateMember(context,scope,id,input,"RELATIONSHIP_CONFIRMED",relationId,relationId,guard,[relationId],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_relationship_intents SET status='CONFIRMED',confirmed_at=?,confirmed_by=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status='DECLARED' AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(at,actor,at,actor,id,relationId,receipt));
  }
  async retireRelationship(context:RequestContext,scope:LeadReadScope,id:string,relationId:string,input:{expectedVersion:unknown;idempotencyKey:string}){
    if(!isCanonicalId(relationId))invalid();
    return this.mutateMember(context,scope,id,input,"RELATIONSHIP_RETIRED",relationId,relationId,"EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.id=? AND r.status IN ('DECLARED','CONFIRMED'))",[relationId],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_relationship_intents SET status='RETIRED',retired_at=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status IN ('DECLARED','CONFIRMED') AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(at,at,actor,id,relationId,receipt));
  }

}
