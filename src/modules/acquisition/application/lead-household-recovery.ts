/** PAP-2398 / PLT-LEAD — committed-only recovery, never replay or infer a failed command. */
import type {RequestContext} from "../../../app/request-context";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {leadReceiptKeyHash} from "./lead-household-command-service";
import {leadAggregateScopeSql,type LeadReadScope} from "./lead-household-read-service";
const operations={
 contact:"CONTACT_UPDATE",addMember:"MEMBER_CREATED",updateMember:"MEMBER_UPDATED",retireMember:"MEMBER_RETIRED",primary:"PRIMARY_MEMBER_UPDATED",addRelation:"RELATIONSHIP_CREATED",updateRelation:"RELATIONSHIP_UPDATED",confirmRelation:"RELATIONSHIP_CONFIRMED",retireRelation:"RELATIONSHIP_RETIRED",
} as const;
function invalid():never{throw new DomainError({code:ErrorCode.AcquisitionInvalidInput,message:"Invalid Lead recovery request",category:"validation",httpStatus:400});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Lead receipt unavailable",category:"not_found",httpStatus:404});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Authenticated acquisition operator required",category:"forbidden",httpStatus:403});}
function obj(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==="object"&&!Array.isArray(v);}
function positive(v:unknown):v is number{return typeof v==="number"&&Number.isSafeInteger(v)&&v>0;}
export async function recoverLeadReceipt(db:D1Database,context:RequestContext,scope:LeadReadScope,raw:unknown){
 const actor=context.actor;
 if(actor?.actorType!=="user"||actor.support||!isCanonicalId(actor.actorId))denied();
 if(!obj(raw)||Object.keys(raw).length!==4||!["kind","key","target","expectedVersion"].every(k=>Object.hasOwn(raw,k)))invalid();
 const {kind,key,target,expectedVersion}=raw;
 if(typeof kind!=="string"||typeof key!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(key))invalid();
 const create=kind==="create",archive=kind==="archive";
 if(!create&&!archive&&!Object.hasOwn(operations,kind))invalid();
 if(create?(target!==null||expectedVersion!==null):(typeof target!=="string"||!isCanonicalId(target)||!positive(expectedVersion)))invalid();
 const access=leadAggregateScopeSql(scope);
 const operation=create?"CREATE":archive&&typeof target==="string"?"ARCHIVE:"+target:operations[kind as keyof typeof operations];
 const hash=await leadReceiptKeyHash(context.environment,actor.actorId,operation,key);
 type Row={lead_id:string;result_json:string};
 let row:Row|null;
 if(create){
  row=await db.prepare("SELECT r.lead_id,r.result_json FROM acquisition_lead_create_receipts r JOIN acquisition_leads l ON l.id=r.lead_id WHERE r.actor_id=? AND r.key_hash=? AND "+access.sql).bind(actor.actorId,hash,...access.args).first<Row>();
 }else if(archive){
  row=await db.prepare("SELECT r.subject_id lead_id,r.result_json FROM command_receipts r JOIN acquisition_leads l ON l.id=r.subject_id WHERE r.command_scope='acquisition.lead.archived' AND r.subject_id=? AND r.idempotency_key_hash=? AND "+access.sql).bind(target,hash,...access.args).first<Row>();
 }else{
  row=await db.prepare("SELECT r.lead_id,r.result_json FROM acquisition_lead_command_receipts r JOIN acquisition_leads l ON l.id=r.lead_id WHERE r.lead_id=? AND r.actor_id=? AND r.operation=? AND r.key_hash=? AND "+access.sql).bind(target,actor.actorId,operation,hash,...access.args).first<Row>();
 }
 if(!row)missing();
 let result:unknown;try{result=JSON.parse(row.result_json);}catch{return missing();}
 if(!obj(result)||result.leadId!==row.lead_id||!isCanonicalId(row.lead_id)||!positive(result.version)||(!create&&(result.leadId!==target||result.version!==Number(expectedVersion)+1)))missing();
 if(create&&typeof result.created!=="boolean"||archive&&result.status!=="ARCHIVED")missing();
 return {leadId:row.lead_id,version:result.version,...(create?{created:result.created as boolean}:{})};
}
