/** PAP-1574: unmounted development-only Guest storage. Enclosing House service must enforce current feature authorization. */
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {canonicalInstant,conflict,invalid,reason} from "../../participation/application/participation-support";
type Scope=Readonly<{personId:string;guestId:string;centerId:string;idempotencyKey:string}>;
export type GuestVisitCommand=Scope&(
 Readonly<{action:"CHECK_IN";expectedPersonVersion:number;expectedGuestVersion:number}>
 |Readonly<{action:"CHECK_OUT";expectedVisitId:string;expectedVersion:1;reason:string}>);
interface ReceiptRow{
 actor_id:string;center_id:string;action:"CHECK_IN"|"CHECK_OUT";key_hash:string;fingerprint:string;
 visit_id:string;person_id:string;guest_id:string;committed_version:number;occurred_at:string;audit_event_id:string;
}
export interface GuestVisitReceipt{
 personId:string;guestId:string;centerId:string;visitId:string;action:"CHECK_IN"|"CHECK_OUT";version:1|2;
 occurredAt:string;auditEventId:string;replayed:boolean;
}
const uuid=(v:unknown):v is string=>typeof v==="string"&&isCanonicalId(v);
const version=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
async function sha(v:string):Promise<string>{
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join("");
}
function localActor(context:RequestContext){
 const a=context.actor;
 if(context.environment!=="development"||!a||a.actorType!=="user"||a.support||!uuid(a.actorId))
  throw new DomainError({code:ErrorCode.InvalidInput,category:"validation",httpStatus:403,message:"Guest storage candidate is not admitted for this context"});
 return a.actorId;
}
export class GuestHouseVisitStoreCandidate{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async transition(context:RequestContext,input:GuestVisitCommand):Promise<GuestVisitReceipt>{
  const actor=localActor(context);
  if(!uuid(input.centerId)||!uuid(input.personId)||!uuid(input.guestId)||typeof input.idempotencyKey!=="string"||!/^[A-Za-z0-9._:-]{1,128}$/.test(input.idempotencyKey))invalid("Invalid Guest Visit command scope");
  if(input.action!=="CHECK_IN"&&input.action!=="CHECK_OUT")invalid("Unknown Guest Visit action");
  const departureReason=input.action==="CHECK_OUT"?reason(input.reason):null;
  if(input.action==="CHECK_IN"&&(!version(input.expectedPersonVersion)||!version(input.expectedGuestVersion)))invalid("Guest entry requires current identity versions");
  if(input.action==="CHECK_OUT"&&(!uuid(input.expectedVisitId)||input.expectedVersion!==1))invalid("Guest checkout requires exact open Visit");
  const keyHash=await sha(JSON.stringify(["guest-house-visit-v1",actor,input.centerId,input.action,input.idempotencyKey]));
  const fingerprint=await sha(JSON.stringify(["guest-house-visit-v1",actor,input.centerId,input.personId,input.guestId,input.action,
   input.action==="CHECK_IN"?[input.expectedPersonVersion,input.expectedGuestVersion]:[input.expectedVisitId,input.expectedVersion,departureReason]]));
  const read=async(replayed:boolean):Promise<GuestVisitReceipt|null>=>{
   const r=await this.db.prepare("SELECT * FROM pinoria_guest_house_visit_receipts WHERE actor_id=? AND center_id=? AND action=? AND key_hash=?").bind(actor,input.centerId,input.action,keyHash).first<ReceiptRow>();
   if(!r)return null;
   const expectedVersion=input.action==="CHECK_IN"?1:2;
   if(r.fingerprint!==fingerprint||r.actor_id!==actor||r.center_id!==input.centerId||r.person_id!==input.personId||r.guest_id!==input.guestId||r.action!==input.action||r.key_hash!==keyHash||r.committed_version!==expectedVersion||!uuid(r.visit_id)||!uuid(r.audit_event_id)||(input.action==="CHECK_OUT"&&r.visit_id!==input.expectedVisitId))conflict("Guest Visit receipt does not match the command");
   return{personId:r.person_id,guestId:r.guest_id,centerId:r.center_id,visitId:r.visit_id,action:r.action,version:expectedVersion,occurredAt:canonicalInstant(r.occurred_at,"receipt timestamp"),auditEventId:r.audit_event_id,replayed};
  };
  const prior=await read(true);if(prior)return prior;
  const at=canonicalInstant(this.clock().toISOString(),"server timestamp");
  const visitId=input.action==="CHECK_IN"?createCanonicalId<"pinoria_guest_house_visit">():parseCanonicalId<"pinoria_guest_house_visit">(input.expectedVisitId);
  const committedVersion=input.action==="CHECK_IN"?1:2;
  const active="EXISTS(SELECT 1 FROM access_users WHERE id=? AND status='active') AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active')";
  const mutation=input.action==="CHECK_IN"?
   this.db.prepare("INSERT INTO pinoria_guest_house_visits(id,person_id,guest_id,center_id,guest_version_at_entry,person_version_at_entry,checked_in_at,checked_in_by_user_id,version) SELECT ?,?,?,?,?,?,?,?,1 WHERE "+active).bind(visitId,input.personId,input.guestId,input.centerId,input.expectedGuestVersion,input.expectedPersonVersion,at,actor,actor,input.centerId):
   this.db.prepare("UPDATE pinoria_guest_house_visits SET checked_out_at=?,checked_out_by_user_id=?,checkout_reason=?,version=2 WHERE id=? AND person_id=? AND guest_id=? AND center_id=? AND version=1 AND checked_out_at IS NULL AND "+active).bind(at,actor,departureReason,visitId,input.personId,input.guestId,input.centerId,actor,input.centerId);
  const event=createAuditEvent(context,input.action==="CHECK_IN"?"PINORIA_GUEST_HOUSE_CHECKED_IN":"PINORIA_GUEST_HOUSE_CHECKED_OUT","pinoria_guest_house_visit",visitId,{personId:input.personId,guestId:input.guestId,centerId:input.centerId,visitVersion:committedVersion,visitOccurredAt:at},{type:"user",id:actor},at);
  const audit=this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN changes()=1 THEN ? ELSE '!' END,?").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion);
  const receipt=this.db.prepare("INSERT INTO pinoria_guest_house_visit_receipts(actor_id,center_id,action,key_hash,fingerprint,visit_id,person_id,guest_id,committed_version,occurred_at,audit_event_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(actor,input.centerId,input.action,keyHash,fingerprint,visitId,input.personId,input.guestId,committedVersion,at,event.id);
  try{await this.db.batch([mutation,audit,receipt]);}catch(e){
   const recovered=await read(true);if(recovered)return recovered;
   if(/GUEST_HOUSE_|HOUSE_VISIT_ALREADY_OPEN|UNIQUE constraint failed|json_valid/.test(String(e)))conflict("Guest Visit transition did not commit");
   throw e;
  }
  const confirmed=await read(false);
  if(!confirmed||confirmed.visitId!==visitId||confirmed.auditEventId!==event.id)conflict("Guest Visit committed receipt could not be verified");
  return confirmed;
 }
}
