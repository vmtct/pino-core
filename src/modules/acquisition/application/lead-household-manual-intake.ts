/** PAP-2402 / PLT-LEAD — preserve canonical F1 intake with scoped receipt projection. */
import type {RequestContext} from "../../../app/request-context";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {childAge,intentKind,normalizeAcquisitionPhone,sourceBrand} from "../domain/acquisition";
import {AcquisitionLeadService} from "./acquisition-lead-service";
import {leadReceiptKeyHash} from "./lead-household-command-service";
import {leadAggregateScopeSql,type LeadReadScope} from "./lead-household-read-service";
function invalid():never{throw new DomainError({code:ErrorCode.AcquisitionInvalidInput,message:"Invalid manual intake request",category:"validation",httpStatus:400});}
function deny():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Manual intake unavailable",category:"forbidden",httpStatus:403});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:"Manual intake receipt unavailable",category:"not_found",httpStatus:404});}
function body(raw:unknown,keys:string[]):Record<string,unknown>{
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).length!==keys.length||!keys.every(k=>Object.hasOwn(raw,k)))invalid();
 return raw as Record<string,unknown>;
}
async function evidence(db:D1Database,context:RequestContext,scope:LeadReadScope,center:unknown,key:unknown){
 const actor=context.actor;
 if(actor?.actorType!=="user"||actor.support||!isCanonicalId(actor.actorId))deny();
 if(typeof center!=="string"||!isCanonicalId(center)||typeof key!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(key))invalid();
 if(!scope.global&&!scope.centerIds.includes(center))deny();
 const active=await db.prepare("SELECT 1 present FROM centers WHERE id=? AND status='active'").bind(center).first();
 if(!active)deny();
 return {centerId:parseCanonicalId<"center">(center),hash:await leadReceiptKeyHash(context.environment,actor.actorId,"MANUAL_INTAKE:"+center,key)};
}
async function project(db:D1Database,scope:LeadReadScope,center:string,hash:string){
 const access=leadAggregateScopeSql(scope);
 const row=await db.prepare("SELECT r.result_json,i.id intentId,l.id actualLeadId,CASE WHEN "+access.sql+" THEN l.id ELSE NULL END leadId FROM command_receipts r JOIN acquisition_intents i ON i.id=r.subject_id JOIN acquisition_leads l ON l.id=i.lead_id JOIN centers c ON c.id=json_extract(i.provenance_json,'$.centerId') WHERE r.command_scope='acquisition.intent.manual-submit' AND r.idempotency_key_hash=? AND c.id=? AND c.status='active' AND i.source_surface='STAFF'").bind(...access.args,hash,center).first<{result_json:string;intentId:string;actualLeadId:string;leadId:string|null}>();
 if(!row)missing();
 let receipt:Record<string,unknown>;
 try{receipt=JSON.parse(row.result_json) as Record<string,unknown>;}catch{return missing();}
 if(!receipt||receipt.intentId!==row.intentId||receipt.leadId!==row.actualLeadId||receipt.status!=="SUBMITTED"||receipt.nextStep!=="MANUAL_CONTACT"||!isCanonicalId(row.intentId)||row.leadId!==null&&!isCanonicalId(row.leadId))missing();
 return {centerId:center,intentId:row.intentId,leadId:row.leadId,status:"SUBMITTED" as const};
}
export class ManualIntakePrewriteRejection extends DomainError{
 constructor(error:DomainError){super({code:error.code,message:"Manual intake was not dispatched",category:error.category,httpStatus:error.httpStatus});}
}
function prewrite(error:unknown):never{
 if(error instanceof DomainError&&(error.code===ErrorCode.AcquisitionInvalidInput&&error.httpStatus===400||error.code===ErrorCode.AccessPermissionDenied&&error.httpStatus===403))throw new ManualIntakePrewriteRejection(error);
 throw error;
}
async function prepareManual(db:D1Database,context:RequestContext,scope:LeadReadScope,secret:string,key:unknown,raw:unknown){
 const b=body(raw,["centerId","phone","sourceBrand","intentKind","childAge"]);
 const {centerId,hash}=await evidence(db,context,scope,b.centerId,key);
 if(typeof b.phone!=="string"||b.phone.length>40||b.childAge===undefined)invalid();
 const input={centerId,phone:normalizeAcquisitionPhone(b.phone),sourceBrand:sourceBrand(b.sourceBrand),intentKind:intentKind(b.intentKind),childAge:childAge(b.childAge)};
 if(new TextEncoder().encode(secret).length<32)throw new Error("Manual intake configuration unavailable");
 const hmac=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const signature=await crypto.subtle.sign("HMAC",hmac,new TextEncoder().encode(JSON.stringify(["manual-intake.v1",input])));
 const fingerprint=Array.from(new Uint8Array(signature),b=>b.toString(16).padStart(2,"0")).join("");
 return {centerId,hash,input,fingerprint};
}
export async function submitHouseholdManualIntake(db:D1Database,context:RequestContext,scope:LeadReadScope,secret:string,key:unknown,raw:unknown){
 const {centerId,hash,input,fingerprint}=await prepareManual(db,context,scope,secret,key,raw).catch(prewrite);
 try{
  await new AcquisitionLeadService(db).submitManual(context,{...input,idempotencyKeyHash:hash,requestFingerprint:fingerprint});
 }catch(error){
  // The canonical service emits AcquisitionInvalidInput only in its input/active Center validation before the batch.
  if(error instanceof DomainError&&error.code===ErrorCode.AcquisitionInvalidInput&&error.httpStatus===400)prewrite(error);
  throw error;
 }
 // Keep post-commit readback outside the prewrite catch. An unavailable projection is uncertainty.
 return project(db,scope,centerId,hash);
}
export async function recoverHouseholdManualIntake(db:D1Database,context:RequestContext,scope:LeadReadScope,raw:unknown){
 const b=body(raw,["centerId","key"]);
 const {centerId,hash}=await evidence(db,context,scope,b.centerId,b.key);
 return project(db,scope,centerId,hash);
}
