/** PAP-2146 / MT-GUEST: canonical primitive profile; no downstream side effects. */
import type { RequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal } from "../../access-control/domain/types";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { emptyGuest, guestFingerprintInput, normalizeGuestPatch, type GuestFields, type GuestGender } from "../domain/mytime-guest";

export const GUEST_ACTIONS={VIEW:"identity.mytime_guest.view",CREATE:"identity.mytime_guest.create",EDIT:"identity.mytime_guest.edit"} as const;
type Action=keyof typeof GUEST_ACTIONS;
type WriteAction=Exclude<Action,"VIEW">;
type Access=Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize"|"getAuthorizedBoFeatureCenterScope"|"getAuthorizedCenterScope"|"hasFounderCenterAuthority">;
type Row={id:string;person_id:string;center_id:string;center_name:string;name:string|null;gender:GuestGender|null;phone:string|null;birth_date:string|null;email:string|null;note:string|null;version:number;created_at:string;updated_at:string;created_by_user_id:string;updated_by_user_id:string};
type Receipt={fingerprint:string;guest_id:string;committed_version:number};
export type GuestProjection=GuestFields&{id:string;personId:string;centerId:string;centerName:string;version:number;createdAt:string;updatedAt:string;createdBy:string|null;updatedBy:string|null};
export type GuestWriteResult={guest:GuestProjection;committedVersion:number;replayed:boolean};
const SELECT="SELECT g.*,c.display_name AS center_name FROM mytime_guest_profiles g JOIN centers c ON c.id=g.center_id AND c.status='active'";
const ACTIVE="SELECT 1 FROM centers WHERE id=? AND status='active'";
const COLUMNS={name:"name",gender:"gender",phone:"phone",birthDate:"birth_date",email:"email",note:"note"} as const;
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Guest action denied",category:"forbidden",httpStatus:403});}
function absent():never{throw new DomainError({code:ErrorCode.NotFound,message:"Guest or Center not found",category:"not_found",httpStatus:404});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Guest version or idempotency conflict",category:"conflict",httpStatus:409});}
function id(value:string){if(!isCanonicalId(value))invalid("Canonical identifier required");return value;}
function key(value:string){if(typeof value!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(value))invalid("Invalid idempotency key");return value;}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
function project(r:Row,names:ReadonlyMap<string,string>):GuestProjection {
 return {id:r.id,personId:r.person_id,centerId:r.center_id,centerName:r.center_name,name:r.name,gender:r.gender,phone:r.phone,birthDate:r.birth_date,email:r.email,note:r.note,version:r.version,createdAt:r.created_at,updatedAt:r.updated_at,createdBy:names.get(r.created_by_user_id)??null,updatedBy:names.get(r.updated_by_user_id)??null};
}
export class MyTimeGuestService {
 constructor(private readonly db:D1Database,private readonly access:Access,private readonly clock=()=>new Date(),private readonly actorNames:(ids:readonly string[])=>Promise<ReadonlyMap<string,string>>=()=>Promise.resolve(new Map<string,string>())){}
 private async auth(ctx:RequestContext,p:AccessPrincipal,action:Action,center:string){
  if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==p.userId||ctx.actor.subject!==p.externalSubject||ctx.actor.support||p.externalProvider==="support")denied();
  const centerId=parseCanonicalId<"center">(id(center)),at=this.clock().toISOString();
  await this.access.validatePrincipal(p);
  await this.access.authorizeSurface(p,"BO",{centerId});
  for(const permission of action==="VIEW"?[GUEST_ACTIONS.VIEW]:[GUEST_ACTIONS.VIEW,GUEST_ACTIONS[action]]){
   const scope=await this.access.getAuthorizedBoFeatureCenterScope(p,permission,at),direct=await this.access.getAuthorizedCenterScope(p,permission,at);
   if(!scope.global&&!scope.centerIds.includes(centerId))denied();
   if(direct.global&&!(await this.access.hasFounderCenterAuthority(p,centerId)))denied();
   await this.access.authorize(p,permission,{centerId},at);
  }
  if(!await this.db.prepare(ACTIVE).bind(centerId).first())absent();
 }
 private async row(center:string,guest:string){const r=await this.db.prepare(SELECT+" WHERE g.center_id=? AND g.id=?").bind(center,guest).first<Row>();if(!r)absent();return r;}
 private async projection(ctx:RequestContext,p:AccessPrincipal,center:string,action:Action,rows:Row[]){
  const names=await this.actorNames([...new Set(rows.flatMap(r=>[r.created_by_user_id,r.updated_by_user_id]))]);
  await this.auth(ctx,p,action,center);return (await Promise.all(rows.map(r=>this.row(center,r.id)))).map(r=>project(r,names));
 }
 async list(ctx:RequestContext,p:AccessPrincipal,center:string,opts:{limit?:number;beforeId?:string}={}){
  const limit=opts.limit??100;if(!Number.isSafeInteger(limit)||limit<1||limit>100)invalid("Invalid list limit");
  const before=opts.beforeId===undefined?null:id(opts.beforeId);
  await this.auth(ctx,p,"VIEW",center);
  const rows=(await this.db.prepare(SELECT+" WHERE g.center_id=?"+(before?" AND g.id<?":"")+" ORDER BY g.id DESC LIMIT ?").bind(...(before?[center,before,limit+1]:[center,limit+1])).all<Row>()).results;
  const page=await this.projection(ctx,p,center,"VIEW",rows.slice(0,limit));
  return {guests:page,nextBeforeId:rows.length>limit?page.at(-1)!.id:null,scopeCenterId:center};
 }
 async detail(ctx:RequestContext,p:AccessPrincipal,center:string,guest:string){
  id(guest);await this.auth(ctx,p,"VIEW",center);return (await this.projection(ctx,p,center,"VIEW",[await this.row(center,guest)]))[0]!;
 }
 async history(ctx:RequestContext,p:AccessPrincipal,center:string,guest:string){
  id(guest);await this.auth(ctx,p,"VIEW",center);await this.row(center,guest);
  await this.access.authorize(p,"access.audit.view",{centerId:parseCanonicalId<"center">(center)});
  const rows=(await this.db.prepare("SELECT a.id,a.occurred_at,a.action,a.actor_id,a.actor_type FROM audit_events a JOIN mytime_guest_profiles g ON g.id=a.subject_id WHERE a.subject_type='mytime_guest' AND g.id=? AND g.center_id=? AND a.outcome='succeeded' AND a.action IN ('identity.mytime_guest_created','identity.mytime_guest_updated') ORDER BY a.occurred_at DESC,a.id DESC LIMIT 100").bind(guest,center).all<{id:string;occurred_at:string;action:string;actor_id:string|null;actor_type:string}>()).results;
  const names=await this.actorNames([...new Set(rows.flatMap(row=>row.actor_id?[row.actor_id]:[]))]);
  await this.auth(ctx,p,"VIEW",center);await this.row(center,guest);
  await this.access.authorize(p,"access.audit.view",{centerId:parseCanonicalId<"center">(center)});
  return {events:rows.map(row=>({id:row.id,occurredAt:row.occurred_at,action:row.action,actorType:row.actor_type,actorName:row.actor_id?names.get(row.actor_id)??null:null})),scopeCenterId:center};
 }
 private async replay(ctx:RequestContext,p:AccessPrincipal,center:string,action:WriteAction,k:string,f:string):Promise<GuestWriteResult|null>{
  const receipt=await this.db.prepare("SELECT fingerprint,guest_id,committed_version FROM mytime_guest_receipts WHERE actor_id=? AND center_id=? AND action=? AND key_hash=?").bind(p.userId,center,action,k).first<Receipt>();
  if(!receipt)return null;if(receipt.fingerprint!==f)conflict();
  await this.auth(ctx,p,action,center);
  return {guest:(await this.projection(ctx,p,center,action,[await this.row(center,receipt.guest_id)]))[0]!,committedVersion:receipt.committed_version,replayed:true};
 }
 private receipt(p:AccessPrincipal,center:string,action:WriteAction,k:string,f:string,guest:string,version:number,event:string){
  return this.db.prepare("INSERT INTO mytime_guest_receipts(actor_id,center_id,action,key_hash,fingerprint,guest_id,committed_version) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM mytime_guest_profiles WHERE id=? AND center_id=? AND last_audit_event_id=?)").bind(p.userId,center,action,k,f,guest,version,guest,center,event);
 }
 async create(ctx:RequestContext,p:AccessPrincipal,input:{centerId:string;idempotencyKey:string;fields:unknown}):Promise<GuestWriteResult>{
  const center=id(input.centerId),at=this.clock().toISOString(),patch=normalizeGuestPatch(input.fields,at.slice(0,10)),fields={...emptyGuest,...patch};
  const k=await hash(key(input.idempotencyKey)),f=await hash(guestFingerprintInput(center,"create",null,null,patch));
  await this.auth(ctx,p,"CREATE",center);const old=await this.replay(ctx,p,center,"CREATE",k,f);if(old)return old;
  const person=createCanonicalId<"person">(),guest=createCanonicalId<"mytime_guest">(),audit=new AuditRepository(this.db);
  const personEvent=createAuditEvent(ctx,"identity.person_created","person",person,{sourceType:"MYTIME_GUEST",sourceId:guest},undefined,at);
  const event=createAuditEvent(ctx,"identity.mytime_guest_created","mytime_guest",guest,{centerId:center,personId:person,version:1,changedFields:Object.keys(patch)},undefined,at);
  await this.auth(ctx,p,"CREATE",center);
  try{await new D1AtomicWriter(this.db).commit([
   this.db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at),
   this.db.prepare("INSERT INTO mytime_guest_profiles(id,person_id,center_id,name,gender,phone,birth_date,email,note,created_at,created_by_user_id,updated_at,updated_by_user_id,last_audit_event_id) VALUES(?,?,(SELECT id FROM centers WHERE id=? AND status='active'),?,?,?,?,?,?,?,?,?,?,?)").bind(guest,person,center,fields.name,fields.gender,fields.phone,fields.birthDate,fields.email,fields.note,at,p.userId,at,p.userId,event.id),
   audit.prepareAppend(personEvent),
   audit.prepareAppend(event),
   this.receipt(p,center,"CREATE",k,f,guest,1,event.id),
  ]);}catch(error){const raced=await this.replay(ctx,p,center,"CREATE",k,f);if(raced)return raced;throw error;}
  const committed=await this.replay(ctx,p,center,"CREATE",k,f);if(!committed)conflict();return {...committed,replayed:false};
 }
 async edit(ctx:RequestContext,p:AccessPrincipal,input:{centerId:string;guestId:string;idempotencyKey:string;expectedVersion:number;fields:unknown}):Promise<GuestWriteResult>{
  const center=id(input.centerId),guest=id(input.guestId),v=input.expectedVersion,at=this.clock().toISOString(),patch=normalizeGuestPatch(input.fields,at.slice(0,10));
  if(!Number.isSafeInteger(v)||v<1||Object.keys(patch).length===0)invalid("Expected version and changed fields required");
  const k=await hash(key(input.idempotencyKey)),f=await hash(guestFingerprintInput(center,"patch",guest,v,patch));
  await this.auth(ctx,p,"EDIT",center);const old=await this.replay(ctx,p,center,"EDIT",k,f);if(old)return old;
  const current=await this.row(center,guest);if(current.version!==v)conflict();
  const keys=Object.keys(patch) as (keyof GuestFields)[];
  const event=createAuditEvent(ctx,"identity.mytime_guest_updated","mytime_guest",parseCanonicalId(guest),{centerId:center,fromVersion:v,toVersion:v+1,changedFields:keys},undefined,at);
  await this.auth(ctx,p,"EDIT",center);
  try{await new D1AtomicWriter(this.db).commit([
   this.db.prepare("UPDATE mytime_guest_profiles SET "+keys.map(key=>COLUMNS[key]+"=?").join(",")+",version=version+1,updated_at=?,updated_by_user_id=?,last_audit_event_id=? WHERE id=? AND center_id=? AND version=? AND EXISTS("+ACTIVE+")").bind(...keys.map(key=>patch[key]),at,p.userId,event.id,guest,center,v,center),
   // Conditional audit and receipt both depend on THIS command's event id, not merely version.
   this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM mytime_guest_profiles WHERE id=? AND center_id=? AND last_audit_event_id=?)").bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,guest,center,event.id),
   this.receipt(p,center,"EDIT",k,f,guest,v+1,event.id),
  ]);}catch(error){const raced=await this.replay(ctx,p,center,"EDIT",k,f);if(raced)return raced;throw error;}
  const committed=await this.replay(ctx,p,center,"EDIT",k,f);if(!committed){await this.row(center,guest);conflict();}return {...committed,replayed:false};
 }
}
