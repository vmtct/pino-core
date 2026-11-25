/** PAP-2287 PLT-LEAD: repeatable authorized atomic household commands. */
import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { expectedLeadVersion, leadContactDeclaration } from "../domain/lead-household";
import { leadAggregateScopeSql, type LeadReadScope } from "./lead-household-read-service";

interface ContactResult {leadId:string;version:number}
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
  private async receipt(scope:LeadReadScope,id:string,actor:string,key:string,fingerprint:string):Promise<ContactResult|null>{
    const access=leadAggregateScopeSql(scope);
    // Authorize the aggregate in the same statement as receipt lookup.
    const row=await this.db.prepare(`SELECT r.fingerprint,r.result_json FROM acquisition_lead_command_receipts r JOIN acquisition_leads l ON l.id=r.lead_id WHERE r.lead_id=? AND r.actor_id=? AND r.operation='CONTACT_UPDATE' AND r.key_hash=? AND ${access.sql}`).bind(id,actor,key,...access.args).first<Receipt>();
    if(!row)return null;
    if(row.fingerprint!==fingerprint)replayConflict();
    return JSON.parse(row.result_json) as ContactResult;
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
}
