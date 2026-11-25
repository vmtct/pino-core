/** PAP-2287 PLT-LEAD: repeatable authorized atomic household commands. */
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { eligibleRelationshipTarget, expectedLeadVersion, leadContactDeclaration, leadMemberDeclaration, leadRelationshipInput } from "../domain/lead-household";
import { leadAggregateScopeSql, type LeadReadScope } from "./lead-household-read-service";

interface ContactResult {leadId:string;version:number}
interface MemberResult extends ContactResult {memberId:string|null}
interface RelationshipResult extends ContactResult {relationshipId:string}
interface CreateResult extends ContactResult {created:boolean}
interface Receipt {fingerprint:string;result_json:string}
function invalid():never {throw new DomainError({code:ErrorCode.AcquisitionInvalidInput,message:"Invalid Lead command",category:"validation",httpStatus:400});}
function missing():never {throw new DomainError({code:ErrorCode.NotFound,message:"Lead not found",category:"not_found",httpStatus:404});}
function conflict():never {throw new DomainError({code:ErrorCode.Conflict,message:"Lead changed or contact unavailable; reload before retrying",category:"conflict",httpStatus:409});}
function replayConflict():never {throw new DomainError({code:ErrorCode.AcquisitionReplayConflict,message:"Idempotency key reused with different input",category:"conflict",httpStatus:409});}
function actorId(context:RequestContext):string {
  if(context.actor?.actorType!=="user"||context.actor.support||!isCanonicalId(context.actor.actorId)) throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Authenticated acquisition operator required",category:"forbidden",httpStatus:403});
  return context.actor.actorId;
}
// Stable identity for opaque client-generated idempotency keys; never hash business payload here.
// A rotated payload HMAC cannot match old receipts, so retries fail closed rather than repeat writes.
export async function leadReceiptKeyHash(environment:string,actor:string,operation:string,key:string):Promise<string>{
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["pino.lead.receipt-key.v1",environment,actor,operation,key.trim()])));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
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
    const key=await leadReceiptKeyHash(context.environment,actor,"CONTACT_UPDATE",input.idempotencyKey);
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
  private async mutateHousehold<T extends {memberId:string|null}|{relationshipId:string}>(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;idempotencyKey:string},operation:string,payload:unknown,identity:T,guard:string,guardArgs:unknown[],child:(receiptId:string,actor:string,at:string)=>D1PreparedStatement|null):Promise<ContactResult&T>{
    const actor=actorId(context);
    if(!isCanonicalId(id)||typeof input.idempotencyKey!=="string"||!input.idempotencyKey.trim()||input.idempotencyKey.length>256)invalid();
    const version=expectedLeadVersion(input.expectedVersion);
    const key=await leadReceiptKeyHash(context.environment,actor,operation,input.idempotencyKey);
    const fingerprint=await this.hmac([operation,id,version,payload]);
    const prior=await this.receipt<ContactResult&T>(scope,id,actor,key,fingerprint,operation);
    if(prior)return prior;
    const current=await this.current(scope,id);
    if(current.status!=="ACTIVE"||current.version!==version)conflict();
    const access=leadAggregateScopeSql(scope);
    const at=this.clock().toISOString(), receiptId=createCanonicalId();
    const result:ContactResult&T={leadId:id,version:version+1,...identity};
    const audit=createAuditEvent(context,"ACQUISITION_LEAD_"+operation,"acquisition_lead",parseCanonicalId(id),{version:result.version,...identity},undefined,at);
    const statements=[
      this.db.prepare(`INSERT OR IGNORE INTO acquisition_lead_command_receipts(id,lead_id,actor_id,operation,key_hash,fingerprint,result_json,completed_at)
        SELECT ?,l.id,?,?,?,?,?,? FROM acquisition_leads l WHERE l.id=? AND l.version=? AND l.status='ACTIVE' AND ${access.sql} AND (${guard})`).bind(receiptId,actor,operation,key,fingerprint,JSON.stringify(result),at,id,version,...access.args,...guardArgs),
    ];
    const write=child(receiptId,actor,at);
    if(write)statements.push(write);
    statements.push(this.db.prepare("UPDATE acquisition_leads SET updated_at=?,updated_by=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(at,actor,id,version,receiptId));
    statements.push(this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(audit.id,audit.occurredAt,audit.requestId,audit.actorType,audit.actorId,audit.action,audit.subjectType,audit.subjectId,audit.outcome,audit.environment,JSON.stringify({version:result.version,...identity}),audit.schemaVersion,receiptId));
    const writes=await new D1AtomicWriter(this.db).commit(statements);
    if(writes[0]?.meta.changes===1){
      if(writes.some(r=>r.meta.changes!==1))throw new Error("Lead member atomic invariant failed");
      return result;
    }
    const raced=await this.receipt<ContactResult&T>(scope,id,actor,key,fingerprint,operation);
    if(raced)return raced;
    await this.current(scope,id);
    return conflict();
  }
  async addMember(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;idempotencyKey:string;member:unknown}){
    const m=leadMemberDeclaration(input.member,this.clock());
    const memberId=createCanonicalId();
    const normalized={...m,ageObservedAt:null};
    return this.mutateHousehold<Pick<MemberResult,"memberId">>(context,scope,id,input,"MEMBER_CREATED",normalized,{memberId},"1=1",[],(receipt,actor,at)=>
      this.db.prepare("INSERT INTO acquisition_lead_members(id,lead_id,display_name,intended_roles_json,gender,birth_precision,birth_year,birth_month,birth_day,reported_age,age_observed_at,interest_kinds_json,created_at,created_by,updated_at,updated_by) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)")
        .bind(memberId,id,m.displayName,JSON.stringify(m.intendedRoles),m.gender,m.birthPrecision,m.birthYear,m.birthMonth,m.birthDay,m.reportedAge,m.ageObservedAt,JSON.stringify(m.interestKinds),at,actor,at,actor,receipt));
  }
  async updateMember(context:RequestContext,scope:LeadReadScope,id:string,memberId:string,input:{expectedVersion:unknown;idempotencyKey:string;member:unknown}){
    if(!isCanonicalId(memberId))invalid();
    const m=leadMemberDeclaration(input.member,this.clock());
    return this.mutateHousehold<Pick<MemberResult,"memberId">>(context,scope,id,input,"MEMBER_UPDATED",[memberId,{...m,ageObservedAt:null}],{memberId},"EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.id=? AND m.status='ACTIVE') AND (?=1 OR NOT EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.from_member_id=? AND r.status<>'RETIRED')) AND (?=1 OR NOT EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.to_member_id=? AND r.status<>'RETIRED'))",[memberId,m.intendedRoles.includes("PARENT")?1:0,memberId,eligibleRelationshipTarget(m,this.clock())?1:0,memberId],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_members SET display_name=?,intended_roles_json=?,gender=?,birth_precision=?,birth_year=?,birth_month=?,birth_day=?,reported_age=?,age_observed_at=?,interest_kinds_json=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status='ACTIVE' AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)")
        .bind(m.displayName,JSON.stringify(m.intendedRoles),m.gender,m.birthPrecision,m.birthYear,m.birthMonth,m.birthDay,m.reportedAge,m.ageObservedAt,JSON.stringify(m.interestKinds),at,actor,id,memberId,receipt));
  }
  async setPrimaryMember(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;idempotencyKey:string;memberId:string|null}){
    const memberId=input.memberId;
    if(memberId!==null&&!isCanonicalId(memberId))invalid();
    return this.mutateHousehold<Pick<MemberResult,"memberId">>(context,scope,id,input,"PRIMARY_MEMBER_UPDATED",memberId,{memberId},"(? IS NULL OR EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.id=? AND m.status='ACTIVE'))",[memberId,memberId],receipt=>
      this.db.prepare("UPDATE acquisition_leads SET primary_contact_member_id=? WHERE id=? AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(memberId,id,receipt));
  }
  async retireMember(context:RequestContext,scope:LeadReadScope,id:string,memberId:string,input:{expectedVersion:unknown;idempotencyKey:string}){
    if(!isCanonicalId(memberId))invalid();
    return this.mutateHousehold<Pick<MemberResult,"memberId">>(context,scope,id,input,"MEMBER_RETIRED",memberId,{memberId},
      "EXISTS(SELECT 1 FROM acquisition_lead_members m WHERE m.lead_id=l.id AND m.id=? AND m.status='ACTIVE') AND (l.primary_contact_member_id IS NULL OR l.primary_contact_member_id<>?) AND NOT EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.status<>'RETIRED' AND (r.from_member_id=? OR r.to_member_id=?))",[memberId,memberId,memberId,memberId],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_members SET status='RETIRED',retired_at=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status='ACTIVE' AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(at,at,actor,id,memberId,receipt));
  }

  async addRelationship(context:RequestContext,scope:LeadReadScope,id:string,input:{expectedVersion:unknown;idempotencyKey:string;relationship:unknown}){
    const r=leadRelationshipInput(input.relationship);
    const relationId=createCanonicalId();
    const date=this.clock().toISOString();
    const endpoints="EXISTS(SELECT 1 FROM acquisition_lead_members a JOIN acquisition_lead_members b ON b.lead_id=a.lead_id WHERE a.lead_id=l.id AND a.id=? AND b.id=? AND a.status='ACTIVE' AND b.status='ACTIVE' AND EXISTS(SELECT 1 FROM json_each(a.intended_roles_json) WHERE value='PARENT') AND (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='STUDENT') OR (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='GUEST') AND ((b.birth_year IS NOT NULL AND date(printf('%04d-%02d-%02d',b.birth_year+18,coalesce(b.birth_month,1),coalesce(b.birth_day,1)),'+0 days',CASE WHEN b.birth_month=2 AND b.birth_day=29 THEN '-1 day' ELSE '+0 days' END)>date(?)) OR (b.birth_precision='UNKNOWN' AND b.reported_age BETWEEN 0 AND 17 AND julianday(date(?))-julianday(date(b.age_observed_at)) BETWEEN 0 AND (17-b.reported_age)*365)))))";
    const duplicate="NOT EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.from_member_id=? AND r.to_member_id=? AND r.relation_label=? AND r.status<>'RETIRED')";
    return this.mutateHousehold<Pick<RelationshipResult,"relationshipId">>(context,scope,id,input,"RELATIONSHIP_CREATED",r,{relationshipId:relationId},endpoints+" AND "+duplicate,[r.fromMemberId,r.toMemberId,date,date,r.fromMemberId,r.toMemberId,r.relationLabel],(receipt,actor,at)=>
      this.db.prepare("INSERT INTO acquisition_lead_relationship_intents(id,lead_id,from_member_id,to_member_id,relation_label,status,created_at,created_by,updated_at,updated_by) SELECT ?,?,?,?,?, 'DECLARED',?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(relationId,id,r.fromMemberId,r.toMemberId,r.relationLabel,at,actor,at,actor,receipt));
  }
  async updateRelationship(context:RequestContext,scope:LeadReadScope,id:string,relationId:string,input:{expectedVersion:unknown;idempotencyKey:string;relationship:unknown}){
    if(!isCanonicalId(relationId))invalid();
    const r=leadRelationshipInput(input.relationship);
    const guard="EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.id=? AND r.status='DECLARED') AND EXISTS(SELECT 1 FROM acquisition_lead_members a JOIN acquisition_lead_members b ON b.lead_id=a.lead_id WHERE a.lead_id=l.id AND a.id=? AND b.id=? AND a.status='ACTIVE' AND b.status='ACTIVE' AND EXISTS(SELECT 1 FROM json_each(a.intended_roles_json) WHERE value='PARENT') AND (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='STUDENT') OR (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='GUEST') AND ((b.birth_year IS NOT NULL AND date(printf('%04d-%02d-%02d',b.birth_year+18,coalesce(b.birth_month,1),coalesce(b.birth_day,1)),'+0 days',CASE WHEN b.birth_month=2 AND b.birth_day=29 THEN '-1 day' ELSE '+0 days' END)>date(?)) OR (b.birth_precision='UNKNOWN' AND b.reported_age BETWEEN 0 AND 17 AND julianday(date(?))-julianday(date(b.age_observed_at)) BETWEEN 0 AND (17-b.reported_age)*365))))) AND NOT EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.id<>? AND r.from_member_id=? AND r.to_member_id=? AND r.relation_label=? AND r.status<>'RETIRED')";
    return this.mutateHousehold<Pick<RelationshipResult,"relationshipId">>(context,scope,id,input,"RELATIONSHIP_UPDATED",[relationId,r],{relationshipId:relationId},guard,[relationId,r.fromMemberId,r.toMemberId,this.clock().toISOString(),this.clock().toISOString(),relationId,r.fromMemberId,r.toMemberId,r.relationLabel],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_relationship_intents SET from_member_id=?,to_member_id=?,relation_label=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status='DECLARED' AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(r.fromMemberId,r.toMemberId,r.relationLabel,at,actor,id,relationId,receipt));
  }
  async confirmRelationship(context:RequestContext,scope:LeadReadScope,id:string,relationId:string,input:{expectedVersion:unknown;idempotencyKey:string}){
    if(!isCanonicalId(relationId))invalid();
    const guard="EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r JOIN acquisition_lead_members a ON a.id=r.from_member_id AND a.lead_id=r.lead_id JOIN acquisition_lead_members b ON b.id=r.to_member_id AND b.lead_id=r.lead_id WHERE r.lead_id=l.id AND r.id=? AND r.status='DECLARED' AND a.status='ACTIVE' AND b.status='ACTIVE' AND EXISTS(SELECT 1 FROM json_each(a.intended_roles_json) WHERE value='PARENT') AND (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='STUDENT') OR (EXISTS(SELECT 1 FROM json_each(b.intended_roles_json) WHERE value='GUEST') AND ((b.birth_year IS NOT NULL AND date(printf('%04d-%02d-%02d',b.birth_year+18,coalesce(b.birth_month,1),coalesce(b.birth_day,1)),'+0 days',CASE WHEN b.birth_month=2 AND b.birth_day=29 THEN '-1 day' ELSE '+0 days' END)>date(?)) OR (b.birth_precision='UNKNOWN' AND b.reported_age BETWEEN 0 AND 17 AND julianday(date(?))-julianday(date(b.age_observed_at)) BETWEEN 0 AND (17-b.reported_age)*365)))))";
    return this.mutateHousehold<Pick<RelationshipResult,"relationshipId">>(context,scope,id,input,"RELATIONSHIP_CONFIRMED",relationId,{relationshipId:relationId},guard,[relationId,this.clock().toISOString(),this.clock().toISOString()],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_relationship_intents SET status='CONFIRMED',confirmed_at=?,confirmed_by=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status='DECLARED' AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(at,actor,at,actor,id,relationId,receipt));
  }
  async retireRelationship(context:RequestContext,scope:LeadReadScope,id:string,relationId:string,input:{expectedVersion:unknown;idempotencyKey:string}){
    if(!isCanonicalId(relationId))invalid();
    return this.mutateHousehold<Pick<RelationshipResult,"relationshipId">>(context,scope,id,input,"RELATIONSHIP_RETIRED",relationId,{relationshipId:relationId},"EXISTS(SELECT 1 FROM acquisition_lead_relationship_intents r WHERE r.lead_id=l.id AND r.id=? AND r.status IN ('DECLARED','CONFIRMED'))",[relationId],(receipt,actor,at)=>
      this.db.prepare("UPDATE acquisition_lead_relationship_intents SET status='RETIRED',retired_at=?,updated_at=?,updated_by=?,version=version+1 WHERE lead_id=? AND id=? AND status IN ('DECLARED','CONFIRMED') AND EXISTS(SELECT 1 FROM acquisition_lead_command_receipts WHERE id=?)").bind(at,at,actor,id,relationId,receipt));
  }

  /** No synthetic Intent: unassigned creation is GLOBAL only; F1 retains its existing real Center-affine submission. */
  async createOrReuse(context:RequestContext,scope:LeadReadScope,input:{idempotencyKey:string;contact:unknown;members?:unknown[];primaryMemberIndex?:number|null}):Promise<CreateResult>{
    const actor=actorId(context);
    if(typeof input.idempotencyKey!=="string"||!input.idempotencyKey.trim()||input.idempotencyKey.length>256)invalid();
    if(input.members!==undefined&&(!Array.isArray(input.members)||input.members.length>20))invalid();
    const contact=leadContactDeclaration(input.contact);
    const now=this.clock(),at=now.toISOString();
    const members=(input.members??[]).map(m=>leadMemberDeclaration(m,now));
    const primary=input.primaryMemberIndex??null;
    if(primary!==null&&(!Number.isSafeInteger(primary)||primary<0||primary>=members.length))invalid();
    const key=await leadReceiptKeyHash(context.environment,actor,"CREATE",input.idempotencyKey);
    const fingerprint=await this.hmac(["create",contact,members.map(m=>({...m,ageObservedAt:null})),primary]);
    const access=leadAggregateScopeSql(scope);
    const replay=async():Promise<CreateResult|null>=>{
      const row=await this.db.prepare(`SELECT r.fingerprint,r.result_json FROM acquisition_lead_create_receipts r JOIN acquisition_leads l ON l.id=r.lead_id WHERE r.actor_id=? AND r.key_hash=? AND ${access.sql}`).bind(actor,key,...access.args).first<Receipt>();
      if(!row)return null;
      if(row.fingerprint!==fingerprint)replayConflict();
      return JSON.parse(row.result_json) as CreateResult;
    };
    const prior=await replay();if(prior)return prior;
    const leadId=createCanonicalId<"acquisition_lead">(),receiptId=createCanonicalId(),memberIds=members.map(()=>createCanonicalId());
    const statements:D1PreparedStatement[]=[
      this.db.prepare("INSERT OR IGNORE INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version,contact_display_name,created_by,updated_by) SELECT ?,'PHONE',?,'ACTIVE',?,?,1,?,?,? WHERE ?=1 AND NOT EXISTS(SELECT 1 FROM acquisition_lead_create_receipts WHERE actor_id=? AND key_hash=?)").bind(leadId,contact.phone,at,at,contact.contactDisplayName,actor,actor,scope.global===true?1:0,actor,key),
      this.db.prepare(`INSERT OR IGNORE INTO acquisition_lead_create_receipts(id,lead_id,actor_id,key_hash,fingerprint,result_json,completed_at)
        SELECT ?,l.id,?,?,?,json_object('leadId',l.id,'version',l.version,'created',json(CASE WHEN l.id=? THEN 'true' ELSE 'false' END)),? FROM acquisition_leads l WHERE l.contact_type='PHONE' AND l.normalized_contact_value=? AND l.status='ACTIVE' AND ${access.sql}
        AND (l.id=? OR (?=0 AND (? IS NULL OR l.contact_display_name=?)))`).bind(receiptId,actor,key,fingerprint,leadId,at,contact.phone,...access.args,leadId,members.length,contact.contactDisplayName,contact.contactDisplayName)
    ];
    for(const [i,m] of members.entries()){
      statements.push(this.db.prepare("INSERT INTO acquisition_lead_members(id,lead_id,display_name,intended_roles_json,gender,birth_precision,birth_year,birth_month,birth_day,reported_age,age_observed_at,interest_kinds_json,created_at,created_by,updated_at,updated_by) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_lead_create_receipts WHERE id=? AND lead_id=?)").bind(memberIds[i],leadId,m.displayName,JSON.stringify(m.intendedRoles),m.gender,m.birthPrecision,m.birthYear,m.birthMonth,m.birthDay,m.reportedAge,m.ageObservedAt,JSON.stringify(m.interestKinds),at,actor,at,actor,receiptId,leadId));
    }
    if(primary!==null)statements.push(this.db.prepare("UPDATE acquisition_leads SET primary_contact_member_id=? WHERE id=? AND EXISTS(SELECT 1 FROM acquisition_lead_create_receipts WHERE id=? AND lead_id=?)").bind(memberIds[primary],leadId,receiptId,leadId));
    const audit=createAuditEvent(context,"ACQUISITION_LEAD_CREATED_OR_REUSED","acquisition_lead",leadId,{},undefined,at);
    statements.push(this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,r.lead_id,?,?,json_object('created',json_extract(r.result_json,'$.created'),'version',json_extract(r.result_json,'$.version')),? FROM acquisition_lead_create_receipts r WHERE r.id=?").bind(audit.id,audit.occurredAt,audit.requestId,audit.actorType,audit.actorId,audit.action,audit.subjectType,audit.outcome,audit.environment,audit.schemaVersion,receiptId));
    await new D1AtomicWriter(this.db).commit(statements);
    const result=await replay();
    if(result)return result;
    // No information about unauthorized duplicate phones or inaccessible receipts.
    if(!scope.global)missing();
    return conflict();
  }

}
