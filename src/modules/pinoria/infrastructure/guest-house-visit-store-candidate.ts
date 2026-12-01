/** PAP-1574: unmounted development-only Guest storage. Enclosing House service must enforce canonical feature authorization; persistence separately requires current exact selected-Center authority. */
import type {GuestHouseRuntimeMode} from "../application/guest-house-visit-runtime-mode";
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {GUEST_VISIT_AUTHORITY_SQL,guestVisitScope,requireGuestVisitAuthority} from "./guest-house-visit-authority";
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
export class GuestHouseVisitStoreCandidate{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date(),private readonly mode:GuestHouseRuntimeMode="DEVELOPMENT"){}
 async transition(context:RequestContext,principal:AccessPrincipal,input:GuestVisitCommand):Promise<GuestVisitReceipt>{
  const scope=guestVisitScope(context,principal,input.centerId,this.mode),actor=scope.actorId;
  if(!uuid(input.centerId)||!uuid(input.personId)||!uuid(input.guestId)||typeof input.idempotencyKey!=="string"||!/^[A-Za-z0-9._:-]{1,128}$/.test(input.idempotencyKey))invalid("Invalid Guest Visit command scope");
  if(input.action!=="CHECK_IN"&&input.action!=="CHECK_OUT")invalid("Unknown Guest Visit action");
  const departureReason=input.action==="CHECK_OUT"?reason(input.reason):null;
  if(input.action==="CHECK_IN"&&(!version(input.expectedPersonVersion)||!version(input.expectedGuestVersion)))invalid("Guest entry requires current identity versions");
  if(input.action==="CHECK_OUT"&&(!uuid(input.expectedVisitId)||input.expectedVersion!==1))invalid("Guest checkout requires exact open Visit");
  const keyHash=await sha(JSON.stringify(["guest-house-visit-v1",actor,input.centerId,input.action,input.idempotencyKey]));
  const fingerprint=await sha(JSON.stringify(["guest-house-visit-v1",actor,input.centerId,input.personId,input.guestId,input.action,
   input.action==="CHECK_IN"?[input.expectedPersonVersion,input.expectedGuestVersion]:[input.expectedVisitId,input.expectedVersion,departureReason]]));
  const read=async(replayed:boolean):Promise<GuestVisitReceipt|null>=>{
   const r=await this.db.prepare("SELECT * FROM pinoria_guest_house_visit_receipts WHERE actor_id=? AND center_id=? AND action=? AND key_hash=? AND "+GUEST_VISIT_AUTHORITY_SQL).bind(actor,input.centerId,input.action,keyHash,...scope.bindings).first<ReceiptRow>();
   if(!r){await requireGuestVisitAuthority(this.db,scope);return null;}
   const expectedVersion=input.action==="CHECK_IN"?1:2;
   if(r.fingerprint!==fingerprint||r.actor_id!==actor||r.center_id!==input.centerId||r.person_id!==input.personId||r.guest_id!==input.guestId||r.action!==input.action||r.key_hash!==keyHash||r.committed_version!==expectedVersion||!uuid(r.visit_id)||!uuid(r.audit_event_id)||(input.action==="CHECK_OUT"&&r.visit_id!==input.expectedVisitId))conflict("Guest Visit receipt does not match the command");
   return{personId:r.person_id,guestId:r.guest_id,centerId:r.center_id,visitId:r.visit_id,action:r.action,version:expectedVersion,occurredAt:canonicalInstant(r.occurred_at,"receipt timestamp"),auditEventId:r.audit_event_id,replayed};
  };
  const prior=await read(true);if(prior)return prior;
  const at=canonicalInstant(this.clock().toISOString(),"server timestamp");
  const visitId=input.action==="CHECK_IN"?createCanonicalId<"pinoria_guest_house_visit">():parseCanonicalId<"pinoria_guest_house_visit">(input.expectedVisitId);
  const committedVersion=input.action==="CHECK_IN"?1:2;
  const active=GUEST_VISIT_AUTHORITY_SQL;
  const mutation=input.action==="CHECK_IN"?
   this.db.prepare("INSERT INTO pinoria_guest_house_visits(id,person_id,guest_id,center_id,guest_version_at_entry,person_version_at_entry,checked_in_at,checked_in_by_user_id,version) SELECT ?,?,?,?,?,?,?,?,1 WHERE "+active).bind(visitId,input.personId,input.guestId,input.centerId,input.expectedGuestVersion,input.expectedPersonVersion,at,actor,...scope.bindings):
   this.db.prepare("UPDATE pinoria_guest_house_visits SET checked_out_at=?,checked_out_by_user_id=?,checkout_reason=?,version=2 WHERE id=? AND person_id=? AND guest_id=? AND center_id=? AND version=1 AND checked_out_at IS NULL AND "+active).bind(at,actor,departureReason,visitId,input.personId,input.guestId,input.centerId,...scope.bindings);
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
