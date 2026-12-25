import { giftOrder } from "./pinoria-gift-order";
/** PAP-2768 / PAP-650 M2: unmounted canonical Gift job store.
 * The mounted adapter must supply a fresh, authorized, server-derived PAP-2041
 * media offer proof; NEVER accept VerifiedGiftOffers directly from a client.
 * No BO Manual authority, PLS, legacy Variant, or checkout writer. */
import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../../../transport/command-replay-evidence";
import { PinoriaSelfLoadoutService, PINORIA_SELF_LOADOUT_SLOTS, prepareSelfLoadoutWrite, type ItemIdsBySlot, type PinoriaSelfLoadoutSlot, type SelfLoadoutResult } from "./pinoria-self-loadout-service";

export const STUDENT_HOUSE_GIFT_PERMISSION = "pinoria.student_house.gift.resolve";
type VisitId = CanonicalId<"student_visit">;
type CenterId = CanonicalId<"center">;
type SelfId = CanonicalId<"pinoria_self">;
type ActorId = CanonicalId<"access_user">;
type StaffId = CanonicalId<"staff_member">;
type ItemId = CanonicalId<"pinoria_item">;
type State = "PENDING" | "SKIPPED" | "COMMITTED" | "FAILED";
type Failure = "CLOSED" | "STALE" | "AUTHORITY_LOST" | "MEDIA_UNAVAILABLE" | "NOT_READY";
export type GiftOfferStamp = Readonly<{ itemId: ItemId; revision: number; slot: PinoriaSelfLoadoutSlot; sha: string }>;
/** Trusted internal proof. Candidate set is the exact ordered database top 3;
 * rendered is its ordered subset after verified R2 metadata/content checks. */
export type VerifiedGiftOffers = Readonly<{ candidates: readonly GiftOfferStamp[]; rendered: readonly GiftOfferStamp[] }>;
export type GiftScope = Readonly<{ visitId: VisitId; centerId: CenterId; selfId: SelfId; visitVersion: number; policyRef: string }>;
type Scope = GiftScope;
export type GiftAction = { action: "SELECT"; itemId: ItemId } | { action: "SKIP"; itemId?: never };
type AdmitInput = Scope & { context: RequestContext; actorId: ActorId; staffId: StaffId; idempotencyKey: string; offers: VerifiedGiftOffers }
 & GiftAction;
type Job = {
 visit_id: VisitId; center_id: CenterId; self_id: SelfId; actor_user_id: ActorId; staff_member_id: StaffId;
 visit_version: number; policy_ref: string; command_key_hash: string; request_fingerprint: string;
 grant_key_hash: string; wearing_key_hash: string; candidate_manifest: string; offer_manifest: string;
 action: "SELECT"|"SKIP"; item_id: ItemId|null; item_revision: number|null; state: State; request_id: CanonicalId<"request">;
 expected_self_version: number|null; expected_loadout_version: number|null; failure_code: Failure|null;
};
type ItemRow = { id: ItemId; slot: PinoriaSelfLoadoutSlot; revision: number; display_name: string; asset_key: string;
 asset_mime_type: "image/png"|"image/webp"; asset_sha256: string; position_x: number; position_y: number; scale: number; rotation_degrees: number|null };
export type GiftJobReceipt = Readonly<{ visitId: VisitId; state: State; itemId: ItemId|null; failureCode: Failure|null }>;
const HASH = /^[0-9a-f]{64}$/;
const reason = "PAP-2768 Student House free Gift";
const candidatesSql = "(SELECT json_group_array(json_object('itemId',item_id,'revision',revision,'slot',slot,'sha',asset_sha256)) FROM (WITH gift_seed(seed) AS (VALUES (?)) SELECT * FROM pinoria_student_house_gift_candidates WHERE self_id=? AND item_id IN (SELECT item_id FROM pinoria_gift_eligible_items WHERE visit_id=(SELECT seed FROM gift_seed)) ORDER BY "+giftOrder("item_id", "(SELECT seed FROM gift_seed)")+" LIMIT 3))";
function bad(message:string):never { throw new DomainError({code:ErrorCode.InvalidInput,category:"validation",httpStatus:400,message}); }
function denied():never { throw new DomainError({code:ErrorCode.AccessPermissionDenied,category:"forbidden",httpStatus:403,message:"Student House Gift authority denied"}); }
function conflict(message:string):never { throw new DomainError({code:ErrorCode.Conflict,category:"conflict",httpStatus:409,message}); }
function local(context:RequestContext) { if(context.environment!=="development"&&context.environment!=="staging")denied(); }
function validScope(s:Scope) {
 if(![s.visitId,s.centerId,s.selfId].every(isCanonicalId)||!Number.isSafeInteger(s.visitVersion)||s.visitVersion<1||
 typeof s.policyRef!=="string"||!s.policyRef.trim()||s.policyRef.length>256)bad("Invalid Gift scope");
}
function manifest(offers:readonly GiftOfferStamp[]):string {
 if(!Array.isArray(offers)||offers.length>3)bad("Invalid Gift offer set");
 const ids=new Set<string>();
 return JSON.stringify(offers.map((x:GiftOfferStamp)=>{
  if(!x||!isCanonicalId(x.itemId)||!Number.isSafeInteger(x.revision)||x.revision<1||!PINORIA_SELF_LOADOUT_SLOTS.includes(x.slot)||!HASH.test(x.sha)||ids.has(x.itemId))bad("Invalid Gift offer stamp");
  ids.add(x.itemId);return {itemId:x.itemId,revision:x.revision,slot:x.slot,sha:x.sha};
 }));
}
function encode(offers:VerifiedGiftOffers) {
 const candidates=manifest(offers.candidates),rendered=manifest(offers.rendered);
 const all=JSON.parse(candidates) as GiftOfferStamp[],subset=JSON.parse(rendered) as GiftOfferStamp[];
 const keys=new Set(subset.map(x=>JSON.stringify(x)));
 if(JSON.stringify(all.filter(x=>keys.has(JSON.stringify(x))))!==rendered)bad("Rendered Gift offers must be an ordered candidate subset");
 return {candidates,rendered,subset};
}
export async function giftOfferToken(s:GiftScope,proof:VerifiedGiftOffers):Promise<string> {
 validScope(s); const offer=encode(proof);
 const bytes=new TextEncoder().encode(JSON.stringify({centerId:s.centerId,visitId:s.visitId,selfId:s.selfId,visitVersion:s.visitVersion,policyRef:s.policyRef,candidates:offer.candidates,rendered:offer.rendered}));
 const digest=await crypto.subtle.digest("SHA-256",bytes);
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
function receipt(j:Job):GiftJobReceipt{return {visitId:j.visit_id,state:j.state,itemId:j.item_id,failureCode:j.failure_code};}
function isConflict(e:unknown){return /PINORIA_GIFT_|PINORIA_SELF_|UNIQUE constraint|NOT NULL constraint|FOREIGN KEY constraint|CHECK constraint|integer overflow/i.test(String(e));}

export class StudentHouseGiftStore {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 private async subjectType(id:VisitId){
  const staff=await this.db.prepare("SELECT 1 FROM workforce_timekeeping_sessions WHERE id=?").bind(id).first();
  return staff?"timekeeping_session":"student_visit";
 }
 private job(visitId:VisitId){return this.db.prepare("SELECT * FROM pinoria_student_house_gift_jobs WHERE visit_id=?").bind(visitId).first<Job>();}
 private async authorized(s:Scope,actorId:ActorId,staffId:StaffId){
  const proof=await this.db.prepare("SELECT 1 ok FROM pinoria_student_house_gift_subjects s JOIN pinoria_student_house_gift_authority a ON a.center_id=s.center_id WHERE s.visit_id=? AND s.center_id=? AND s.self_id=? AND s.visit_version=? AND a.actor_user_id=? AND a.staff_member_id=? AND (SELECT count(*) FROM pinoria_student_house_gift_subjects x WHERE x.visit_id=s.visit_id)=1").bind(s.visitId,s.centerId,s.selfId,s.visitVersion,actorId,staffId).first();
  if(!proof)denied();
 }
 /** Resolve from the actual open Visit, never a Self ID supplied by a client. */
 async stationScope(input:Omit<GiftScope,"selfId">,actorId:ActorId,staffId:StaffId):Promise<GiftScope>{
  if(!isCanonicalId(input.visitId)||!isCanonicalId(input.centerId)||!isCanonicalId(actorId)||!isCanonicalId(staffId))bad("Invalid Gift identity");
  const row=await this.db.prepare("SELECT self_id,visit_version FROM pinoria_student_house_gift_subjects WHERE visit_id=? AND center_id=? AND (SELECT count(*) FROM pinoria_student_house_gift_subjects x WHERE x.visit_id=?)=1").bind(input.visitId,input.centerId,input.visitId).first<{self_id:SelfId;visit_version:number}>();
  if(!row)denied(); const scope={...input,selfId:row.self_id}; validScope(scope);
  if(row.visit_version!==input.visitVersion)conflict("Gift Visit changed");
  await this.authorized(scope,actorId,staffId); return scope;
 }
 async stationStatus(scope:GiftScope,actorId:ActorId,staffId:StaffId):Promise<GiftJobReceipt|null>{
  await this.authorized(scope,actorId,staffId); const j=await this.job(scope.visitId);
  if(!j)return null; if(j.center_id!==scope.centerId||j.self_id!==scope.selfId||j.visit_version!==scope.visitVersion||j.policy_ref!==scope.policyRef)conflict("Gift Visit binding changed");
  return receipt(j);
 }
 /** An exact retry remains replayable after the awarded Item leaves discovery.
  * Stored proof is used ONLY for an already accepted command, never new admission. */
 async stationReplay(input:Omit<AdmitInput,"offers"|"action"|"itemId"> & GiftAction & {offerToken:string}):Promise<GiftJobReceipt|null>{
  local(input.context); await this.authorized(input,input.actorId,input.staffId);
  const j=await this.job(input.visitId); if(!j)return null;
  if(j.actor_user_id!==input.actorId||j.staff_member_id!==input.staffId||j.center_id!==input.centerId||j.self_id!==input.selfId||j.visit_version!==input.visitVersion||j.policy_ref!==input.policyRef)conflict("Visit Gift already resolved or accepted");
  const offers:VerifiedGiftOffers={candidates:JSON.parse(j.candidate_manifest) as GiftOfferStamp[],rendered:JSON.parse(j.offer_manifest) as GiftOfferStamp[]};
  if(await giftOfferToken(input,offers)!==input.offerToken)conflict("Gift offer token changed");
  return this.accept({...input,offers});
 }
 /** Internal pending scan only. No client-provided actor, Visit, or retry cursor. */
 async pending(limit:number,visitId?:VisitId){
  if(!Number.isSafeInteger(limit)||limit<1||limit>8)bad("Gift worker batch must be 1-8");
  if(visitId!==undefined&&!isCanonicalId(visitId))bad("Invalid Gift recovery Visit");
  const rows=visitId===undefined?await this.db.prepare("SELECT * FROM pinoria_student_house_gift_jobs WHERE state=\x27PENDING\x27 ORDER BY accepted_at,visit_id LIMIT ?").bind(limit).all<Job>():await this.db.prepare("SELECT * FROM pinoria_student_house_gift_jobs WHERE state=\x27PENDING\x27 AND visit_id=? LIMIT ?").bind(visitId,limit).all<Job>();
  return rows.results;
 }
 async checkPending(visitId:VisitId):Promise<"READY"|Failure|"TERMINAL">{
  const j=await this.job(visitId); if(!j||j.state!=="PENDING")return "TERMINAL";
  const v=await this.db.prepare("SELECT checked_out_at,center_id,version FROM student_visits WHERE id=? UNION ALL SELECT check_out_at,center_id,1 FROM workforce_timekeeping_sessions WHERE id=?").bind(visitId,visitId).first<{checked_out_at:string|null;center_id:CenterId;version:number}>();
  if(!v||v.checked_out_at!==null)return "CLOSED";
  if(v.center_id!==j.center_id||v.version!==j.visit_version)return "STALE";
  const subject=await this.db.prepare("SELECT self_id FROM pinoria_student_house_gift_subjects WHERE visit_id=? AND center_id=? AND (SELECT count(*) FROM pinoria_student_house_gift_subjects WHERE visit_id=?)=1").bind(visitId,j.center_id,visitId).first<{self_id:SelfId}>();
  if(subject?.self_id!==j.self_id)return "STALE";
  const authority=await this.db.prepare("SELECT 1 ok FROM pinoria_student_house_gift_authority WHERE actor_user_id=? AND staff_member_id=? AND center_id=?").bind(j.actor_user_id,j.staff_member_id,j.center_id).first();
  if(!authority)return "AUTHORITY_LOST";
  const activeSet=await this.db.prepare("SELECT 1 FROM pinoria_self_active_sets WHERE self_id=? AND set_item_id IS NOT NULL").bind(j.self_id).first();
  if(activeSet)return "NOT_READY";
  const current=await new PinoriaSelfLoadoutService(this.db,this.clock).read(j.self_id,j.center_id);
  if(!current.ready)return "NOT_READY";
  return "READY";
 }
 /** Internal only; caller has separately checked actual AccessService and TV policy. */
 async accept(input:AdmitInput,policyGuard?:D1PreparedStatement):Promise<GiftJobReceipt>{
  const {context,actorId,staffId}=input;local(context);validScope(input);
  if(!isCanonicalId(actorId)||!isCanonicalId(staffId)||context.actor?.actorType!=="user"||context.actor.actorId!==actorId||context.actor.support)denied();
  if(typeof input.idempotencyKey!=="string"||input.idempotencyKey.length<8||input.idempotencyKey.length>160||input.idempotencyKey.trim()!==input.idempotencyKey)bad("Invalid Gift idempotency key");
  if(input.action!=="SELECT"&&input.action!=="SKIP")bad("Invalid Gift action");
  const offers=encode(input.offers),item=input.action==="SELECT"?offers.subset.find(x=>x.itemId===input.itemId):null;
  if(input.action==="SELECT"&&!item)conflict("Gift item is not in the verified offer");
  if(input.action==="SKIP"&&input.itemId!==undefined)bad("Skip must not name an Item");
  await this.authorized(input,actorId,staffId);
  const body={actorId,staffId,centerId:input.centerId,visitId:input.visitId,selfId:input.selfId,visitVersion:input.visitVersion,policyRef:input.policyRef,action:input.action,itemId:item?.itemId??null,candidates:offers.candidates,rendered:offers.rendered};
  const ev=await commandReplayEvidence({method:"POST",path:"pinoria/internal/student-house/gift",idempotencyKey:"PAP2768:"+input.idempotencyKey,body});
  const match=(existing:Job)=>{if(existing.actor_user_id!==actorId||existing.staff_member_id!==staffId||existing.center_id!==input.centerId||existing.self_id!==input.selfId||existing.command_key_hash!==ev.idempotencyKeyHash||existing.request_fingerprint!==ev.requestFingerprint)conflict("Visit Gift already resolved or accepted");return receipt(existing);};
  const existing=await this.job(input.visitId);if(existing)return match(existing);
  const grant=await commandReplayEvidence({method:"POST",path:"pinoria/internal/student-house/gift/grant",idempotencyKey:"PAP2768-GRANT:"+input.visitId,body});
  const wearing=await commandReplayEvidence({method:"POST",path:"pinoria/internal/student-house/gift/wearing",idempotencyKey:"PAP2768-WEARING:"+input.visitId,body});
  const at=this.clock().toISOString(),state=input.action==="SELECT"?"PENDING":"SKIPPED";
  const audit=createAuditEvent(context,input.action==="SELECT"?"PINORIA_STUDENT_HOUSE_GIFT_ACCEPTED":"PINORIA_STUDENT_HOUSE_GIFT_SKIPPED",await this.subjectType(input.visitId),input.visitId,{centerId:input.centerId,selfId:input.selfId,itemId:item?.itemId??null,requestFingerprint:ev.requestFingerprint},{type:"user",id:actorId},at);
  const insert=this.db.prepare("INSERT INTO pinoria_student_house_gift_jobs(visit_id,center_id,self_id,actor_user_id,staff_member_id,visit_version,policy_ref,command_key_hash,request_fingerprint,grant_key_hash,wearing_key_hash,candidate_manifest,offer_manifest,action,item_id,item_revision,state,request_id,accepted_at,settled_at,admission_audit_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
   .bind(input.visitId,input.centerId,input.selfId,actorId,staffId,input.visitVersion,input.policyRef,ev.idempotencyKeyHash,ev.requestFingerprint,grant.idempotencyKeyHash,wearing.idempotencyKeyHash,offers.candidates,offers.rendered,input.action,item?.itemId??null,item?.revision??null,state,context.requestId,at,state==="SKIPPED"?at:null,audit.id);
  try{await this.db.batch([...(policyGuard?[policyGuard]:[]),new AuditRepository(this.db).prepareAppend(audit),insert]);}
  catch(e){if(!isConflict(e))throw e;await this.authorized(input,actorId,staffId);const replay=await this.job(input.visitId);if(replay)return match(replay);return conflict("Gift admission changed; refresh offers");}
  const saved=await this.job(input.visitId);if(!saved)throw new Error("Gift acceptance receipt absent");return match(saved);
 }
 /** Trusted worker only: fresh policy and server-side media proof required.
  * All canonical effects are one D1 batch; a pending or failed job never equips. */
 async settle(context:RequestContext,visitId:VisitId,proof:VerifiedGiftOffers,policyGuard?:D1PreparedStatement):Promise<GiftJobReceipt>{
  local(context);if(!isCanonicalId(visitId))bad("Invalid Visit");
  const j=await this.job(visitId);if(!j)conflict("Gift job absent");
  if(j.state!=="PENDING")return receipt(j);
  const scope={visitId:j.visit_id,centerId:j.center_id,selfId:j.self_id,visitVersion:j.visit_version,policyRef:j.policy_ref};
  await this.authorized(scope,j.actor_user_id,j.staff_member_id);
  const offers=encode(proof);if(offers.candidates!==j.candidate_manifest||offers.rendered!==j.offer_manifest)conflict("Gift offer changed");
  const stamp=offers.subset.find(x=>x.itemId===j.item_id&&x.revision===j.item_revision);if(!stamp)conflict("Gift item no longer offered");
  const activeSet=await this.db.prepare("SELECT 1 FROM pinoria_self_active_sets WHERE self_id=? AND set_item_id IS NOT NULL").bind(j.self_id).first();
  if(activeSet)conflict("Personal Wearing required; active Set overlay must not be changed implicitly");
  const row=await this.db.prepare("SELECT id,slot,revision,display_name,asset_key,asset_mime_type,asset_sha256,position_x,position_y,scale,rotation_degrees FROM pinoria_items WHERE id=? AND revision=? AND status='PUBLISHED' AND check_in_item=1 AND item_type IN ('WEARABLE','ACCESSORY')").bind(stamp.itemId,stamp.revision).first<ItemRow>();
  if(!row||row.slot!==stamp.slot||row.asset_sha256!==stamp.sha)conflict("Gift catalog changed");
  const self=await this.db.prepare("SELECT version FROM pinoria_selfs WHERE id=? AND status='ACTIVE'").bind(j.self_id).first<{version:number}>();
  if(!self)conflict("Gift Avatar unavailable");
  const prior=await this.db.prepare("SELECT status,revision FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").bind(j.self_id,row.id).first<{status:string;revision:number}>();
  if(prior&&prior.status!=="REVOKED")conflict("Gift Item already owned");
  const current=await new PinoriaSelfLoadoutService(this.db,this.clock).read(j.self_id,j.center_id);
  if(!current.ready)conflict("Personal Wearing is not ready");
  const at=this.clock().toISOString(),revision=(prior?.revision??0)+1,selfVersion=self.version+1;
  const next:SelfLoadoutResult={...current,version:current.version+1,updatedAt:at,slots:{...current.slots,[row.slot]:{itemId:row.id,slot:row.slot,displayName:row.display_name,itemRevision:row.revision,assetKey:row.asset_key,assetMimeType:row.asset_mime_type,assetSha256:row.asset_sha256,positionX:row.position_x,positionY:row.position_y,scale:row.scale,rotationDegrees:row.rotation_degrees}}};
  const itemIdsBySlot=Object.fromEntries(PINORIA_SELF_LOADOUT_SLOTS.map(slot=>[slot,next.slots[slot]?.itemId??null])) as ItemIdsBySlot;
  // Abort even on zero matches; D1 batch is transactional, no external effects.
  const guard=this.db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM pinoria_student_house_gift_jobs j JOIN pinoria_student_house_gift_subjects s ON s.visit_id=j.visit_id AND s.center_id=j.center_id AND s.self_id=j.self_id AND s.visit_version=j.visit_version JOIN pinoria_student_house_gift_authority a ON a.actor_user_id=j.actor_user_id AND a.staff_member_id=j.staff_member_id AND a.center_id=j.center_id WHERE j.visit_id=? AND j.state='PENDING' AND j.request_fingerprint=? AND s.self_version=? AND (SELECT count(*) FROM pinoria_student_house_gift_subjects x WHERE x.visit_id=j.visit_id)=1 AND j.candidate_manifest="+candidatesSql+" AND COALESCE((SELECT version FROM pinoria_self_loadouts WHERE self_id=j.self_id),0)=? AND NOT EXISTS(SELECT 1 FROM pinoria_self_active_sets WHERE self_id=j.self_id AND set_item_id IS NOT NULL)) THEN 1 ELSE abs(-9223372036854775808) END AS gift_commit_guard").bind(visitId,j.request_fingerprint,self.version,visitId,j.self_id,current.version);
  const grantReceiptId=createCanonicalId<"pinoria_self_item_receipt">();
  const grantReceipt=this.db.prepare("INSERT INTO pinoria_self_item_command_receipts(id,self_id,command_scope,idempotency_key_hash,request_fingerprint,result_json,actor_user_id,request_id,created_at) VALUES(?,(SELECT id FROM pinoria_selfs WHERE id=? AND status='ACTIVE' AND version=?),'GRANT',?,?,?,?,?,?)")
   .bind(grantReceiptId,j.self_id,self.version,j.grant_key_hash,j.request_fingerprint,JSON.stringify({selfId:j.self_id,itemId:row.id,status:"ACTIVE",revision,selfVersion}),j.actor_user_id,j.request_id,at);
  const cas=this.db.prepare("UPDATE pinoria_selfs SET version=version+1,updated_at=? WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM pinoria_self_item_command_receipts WHERE id=?)").bind(at,j.self_id,self.version,grantReceiptId);
  const owner=prior?this.db.prepare("UPDATE pinoria_self_item_ownership SET status='ACTIVE',revision=?,provenance='SYSTEM',last_actor_user_id=?,last_reason=?,revoked_at=NULL,updated_at=? WHERE self_id=? AND item_id=? AND status='REVOKED' AND revision=?").bind(revision,j.actor_user_id,reason,at,j.self_id,row.id,prior.revision):
   this.db.prepare("INSERT INTO pinoria_self_item_ownership(self_id,item_id,status,revision,provenance,last_actor_user_id,last_reason,first_granted_at,updated_at) VALUES(?,?,'ACTIVE',1,'SYSTEM',?,?,?,?)").bind(j.self_id,row.id,j.actor_user_id,reason,at,at);
  const event=this.db.prepare("INSERT INTO pinoria_self_item_ownership_events(id,self_id,item_id,revision,action,provenance,actor_user_id,reason,request_id,created_at) VALUES(?,?,?,?,'GRANT','SYSTEM',?,?,?,?)").bind(createCanonicalId<"pinoria_self_item_event">(),j.self_id,row.id,revision,j.actor_user_id,reason,j.request_id,at);
  const auditContext:RequestContext={environment:context.environment,requestId:j.request_id};
  const audit=createAuditEvent(auditContext,"PINORIA_SELF_ITEM_GRANT","pinoria_self",j.self_id,{visitId,centerId:j.center_id,itemId:row.id,revision,provenance:"SYSTEM"},{type:"user",id:j.actor_user_id},at);
  const loadout=prepareSelfLoadoutWrite(this.db,{context:auditContext,actorId:j.actor_user_id,centerId:j.center_id,selfId:j.self_id,expectedVersion:current.version,itemIdsBySlot,reason,evidence:{idempotencyKeyHash:j.wearing_key_hash,requestFingerprint:j.request_fingerprint}},current,next);
  const finalize=this.db.prepare("UPDATE pinoria_student_house_gift_jobs SET state='COMMITTED',settled_at=?,settlement_audit_id=?,expected_self_version=?,expected_loadout_version=? WHERE visit_id=? AND state='PENDING'").bind(at,audit.id,self.version,current.version,visitId);
  try{await this.db.batch([...(policyGuard?[policyGuard]:[]),guard,grantReceipt,cas,owner,event,new AuditRepository(this.db).prepareAppend(audit),...loadout,finalize]);}
  catch(e){if(!isConflict(e))throw e;const replay=await this.job(visitId);if(replay?.state==="COMMITTED")return receipt(replay);conflict("Gift settlement changed; no partial effects");}
  const saved=await this.job(visitId);if(saved?.state!=="COMMITTED")throw new Error("Gift settlement receipt absent");return receipt(saved);
 }
 /** Internal worker terminal classification only; no automatic conversion of
  * infrastructure failure to a business failure. No grant or equip statements. */
 async fail(context:RequestContext,visitId:VisitId,failure:Failure):Promise<GiftJobReceipt>{
  local(context);if(!isCanonicalId(visitId)||!["CLOSED","STALE","AUTHORITY_LOST","MEDIA_UNAVAILABLE","NOT_READY"].includes(failure))bad("Invalid Gift failure");
  const j=await this.job(visitId);if(!j)conflict("Gift job absent");if(j.state!=="PENDING")return receipt(j);
  const at=this.clock().toISOString(),audit=createAuditEvent({environment:context.environment,requestId:j.request_id},"PINORIA_STUDENT_HOUSE_GIFT_FAILED",await this.subjectType(j.visit_id),j.visit_id,{centerId:j.center_id,selfId:j.self_id,failureCode:failure},{type:"system",id:null},at);
  const terminal=this.db.prepare("UPDATE pinoria_student_house_gift_jobs SET state='FAILED',settled_at=?,settlement_audit_id=?,failure_code=? WHERE visit_id=? AND state='PENDING'").bind(at,audit.id,failure,visitId);
  // Guard before audit avoids orphan failure receipts during simultaneous settle.
  const guard=this.db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM pinoria_student_house_gift_jobs WHERE visit_id=? AND state='PENDING') THEN 1 ELSE abs(-9223372036854775808) END").bind(visitId);
  try{await this.db.batch([guard,new AuditRepository(this.db).prepareAppend(audit),terminal]);}
  catch(e){if(!isConflict(e))throw e;const replay=await this.job(visitId);if(replay&&replay.state!=="PENDING")return receipt(replay);throw e;}
  const saved=await this.job(visitId);if(!saved||saved.state!=="FAILED")throw new Error("Gift failure receipt absent");return receipt(saved);
 }
}
