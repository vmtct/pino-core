/** PAP-2399 / PLT-LEAD — atomic F1 lifecycle under current household scope. */
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {expectedLeadVersion} from "../domain/lead-household";
import {leadReceiptKeyHash} from "./lead-household-command-service";
import {leadAggregateScopeSql,type LeadReadScope} from "./lead-household-read-service";
const actions={
 contacted:{allowed:["SUBMITTED"],status:"CONTACTED",audit:"ACQUISITION_INTENT_CONTACTED"},
 "verify-contact":{allowed:["SUBMITTED","CONTACTED"],status:"CONTACT_VERIFIED",audit:"ACQUISITION_CONTACT_VERIFIED"},
 close:{allowed:["SUBMITTED","CONTACTED","CONTACT_VERIFIED"],status:"CLOSED",audit:"ACQUISITION_INTENT_CLOSED"},
} as const;
export type HouseholdIntentAction=keyof typeof actions;
export function isHouseholdIntentAction(value:string):value is HouseholdIntentAction{return Object.hasOwn(actions,value);}
function invalid():never{throw new DomainError({code:ErrorCode.AcquisitionInvalidInput,message:"Invalid household Intent command",category:"validation",httpStatus:400});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Household Intent unavailable",category:"not_found",httpStatus:404});}
function conflict():never{throw new DomainError({code:ErrorCode.AcquisitionStaleVersion,message:"Intent changed or transition unavailable",category:"conflict",httpStatus:409});}
function replayConflict():never{throw new DomainError({code:ErrorCode.AcquisitionReplayConflict,message:"Idempotency key reused with different input",category:"conflict",httpStatus:409});}
type Input={expectedVersion:unknown;idempotencyKey:string;reason?:unknown};
type Receipt={leadId:string;intentId:string;status:typeof actions[HouseholdIntentAction]["status"];version:number};
export async function transitionHouseholdIntent(db:D1Database,context:RequestContext,scope:LeadReadScope,secret:string,leadId:string,intentId:string,action:HouseholdIntentAction,input:Input):Promise<Receipt>{
 const actor=context.actor;
 if(actor?.actorType!=="user"||actor.support||!isCanonicalId(actor.actorId))throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Authenticated acquisition operator required",category:"forbidden",httpStatus:403});
 if(!isCanonicalId(leadId)||!isCanonicalId(intentId)||!isHouseholdIntentAction(action)||! /^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey))invalid();
 const version=expectedLeadVersion(input.expectedVersion);
 if(version===Number.MAX_SAFE_INTEGER)invalid();
 const reason=action==="close"&&typeof input.reason==="string"?input.reason.trim():null;
 if(action==="close"?(!reason||reason.length>240):input.reason!==undefined)invalid();
 const rule=actions[action],access=leadAggregateScopeSql(scope);
 const operation="HOUSEHOLD_INTENT:"+action+":"+leadId+":"+intentId;
 const keyHash=await leadReceiptKeyHash(context.environment,actor.actorId,operation,input.idempotencyKey);
 if(new TextEncoder().encode(secret).length<32)throw new Error("Intent fingerprint key unavailable");
 const hmac=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const bytes=await crypto.subtle.sign("HMAC",hmac,new TextEncoder().encode(JSON.stringify([operation,version,reason])));
 const fingerprint=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
 const commandScope="acquisition.household.intent."+action;
 const read=()=>db.prepare("SELECT i.version,i.status,l.status leadStatus FROM acquisition_intents i JOIN acquisition_leads l ON l.id=i.lead_id WHERE i.id=? AND l.id=? AND "+access.sql).bind(intentId,leadId,...access.args).first<{version:number;status:string;leadStatus:string}>();
 const replay=async():Promise<Receipt|null>=>{
  const row=await db.prepare("SELECT r.request_fingerprint,r.result_json FROM command_receipts r JOIN acquisition_intents i ON i.id=r.subject_id JOIN acquisition_leads l ON l.id=i.lead_id WHERE r.command_scope=? AND r.idempotency_key_hash=? AND i.id=? AND l.id=? AND "+access.sql).bind(commandScope,keyHash,intentId,leadId,...access.args).first<{request_fingerprint:string;result_json:string}>();
  if(!row)return null;
  if(row.request_fingerprint!==fingerprint)replayConflict();
  const result=JSON.parse(row.result_json) as Receipt;
  if(result.leadId!==leadId||result.intentId!==intentId||result.version!==version+1||result.status!==rule.status)throw new Error("Invalid Intent receipt");
  return result;
 };
 const prior=await replay();if(prior)return prior;
 const current=await read();if(!current)missing();
 if(current.leadStatus!=="ACTIVE"||current.version!==version||!(rule.allowed as readonly string[]).includes(current.status))conflict();
 const at=new Date().toISOString(),receiptId=createCanonicalId<"command_receipt">();
 const result:Receipt={leadId,intentId,status:rule.status,version:version+1};
 const states=rule.allowed.map(()=>"?").join(",");
 const receipt=db.prepare("INSERT OR IGNORE INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM acquisition_intents i JOIN acquisition_leads l ON l.id=i.lead_id WHERE i.id=? AND l.id=? AND l.status='ACTIVE' AND i.version=? AND i.status IN ("+states+") AND "+access.sql+")").bind(receiptId,commandScope,keyHash,fingerprint,intentId,JSON.stringify(result),at,intentId,leadId,version,...rule.allowed,...access.args);
 const updateFields=action==="contacted"?"contacted_at=COALESCE(contacted_at,?)":action==="verify-contact"?"contacted_at=COALESCE(contacted_at,?),verified_at=?,verification_method='ZALO_MANUAL'":"closed_at=?,close_reason=?";
 const updateArgs=action==="contacted"?[at]:action==="verify-contact"?[at,at]:[at,reason];
 const update=db.prepare("UPDATE acquisition_intents SET status=?, "+updateFields+",updated_at=?,version=version+1 WHERE id=? AND lead_id=? AND version=? AND status IN ("+states+") AND EXISTS(SELECT 1 FROM command_receipts WHERE id=?)").bind(rule.status,...updateArgs,at,intentId,leadId,version,...rule.allowed,receiptId);
 const audit=createAuditEvent(context,rule.audit,"acquisition_intent",parseCanonicalId<"acquisition_intent">(intentId),{status:rule.status},undefined,at);
 const event=db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM command_receipts WHERE id=?) AND EXISTS(SELECT 1 FROM acquisition_intents WHERE id=? AND lead_id=? AND version=? AND status=?)").bind(audit.id,audit.occurredAt,audit.requestId,audit.actorType,audit.actorId,audit.action,audit.subjectType,audit.subjectId,audit.outcome,audit.environment,JSON.stringify(audit.payload),audit.schemaVersion,receiptId,intentId,leadId,result.version,result.status);
 const writes=await new D1AtomicWriter(db).commit([receipt,update,event]);
 if(Number(writes[0]?.meta.changes??0)>0&&Number(writes[1]?.meta.changes??0)!==1)throw new Error("Guarded Intent transition failed");
 const committed=await replay();if(committed)return committed;
 // Never emit a definitive rejection after an atomic receipt was inserted.
 // Scope may change between the commit and the scoped readback.
 if(Number(writes[0]?.meta.changes??0)>0)throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:"Intent outcome readback unavailable",category:"infrastructure",httpStatus:503});
 if(!await read())missing();
 return conflict();
}
/** PAP-2399 — read committed child receipt and current child snapshot together. */
export async function recoverHouseholdIntent(db:D1Database,context:RequestContext,scope:LeadReadScope,leadId:string,intentId:string,raw:unknown){
 const actor=context.actor;
 if(actor?.actorType!=="user"||actor.support||!isCanonicalId(actor.actorId))throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Authenticated acquisition operator required",category:"forbidden",httpStatus:403});
 if(!isCanonicalId(leadId)||!isCanonicalId(intentId)||!raw||typeof raw!=="object"||Array.isArray(raw))invalid();
 const body=raw as Record<string,unknown>;
 if(Object.keys(body).length!==3||!["action","key","expectedVersion"].every(k=>Object.hasOwn(body,k)))invalid();
 const {action,key,expectedVersion}=body;
 if(typeof action!=="string"||!isHouseholdIntentAction(action)||typeof key!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(key))invalid();
 const version=expectedLeadVersion(expectedVersion);
 if(version===Number.MAX_SAFE_INTEGER)invalid();
 const access=leadAggregateScopeSql(scope),operation="HOUSEHOLD_INTENT:"+action+":"+leadId+":"+intentId;
 const hash=await leadReceiptKeyHash(context.environment,actor.actorId,operation,key);
 const row=await db.prepare("SELECT r.result_json,i.version currentVersion,i.status currentStatus FROM command_receipts r JOIN acquisition_intents i ON i.id=r.subject_id JOIN acquisition_leads l ON l.id=i.lead_id WHERE r.command_scope=? AND r.idempotency_key_hash=? AND i.id=? AND l.id=? AND "+access.sql).bind("acquisition.household.intent."+action,hash,intentId,leadId,...access.args).first<{result_json:string;currentVersion:number;currentStatus:string}>();
 if(!row)missing();
 let result:Receipt;
 try{result=JSON.parse(row.result_json) as Receipt;}catch{return missing();}
 if(!result||result.leadId!==leadId||result.intentId!==intentId||result.status!==actions[action].status||result.version!==version+1||!Number.isSafeInteger(row.currentVersion)||row.currentVersion<result.version||!["SUBMITTED","CONTACTED","CONTACT_VERIFIED","CLOSED"].includes(row.currentStatus)||(row.currentVersion===result.version&&row.currentStatus!==result.status))missing();
 return {leadId,intentId,status:result.status,version:result.version,currentVersion:row.currentVersion,currentStatus:row.currentStatus};
}
