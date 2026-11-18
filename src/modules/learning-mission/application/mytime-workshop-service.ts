// PAP-2163 / PLT-MYTIME-WORKSHOP. Application contract; adapters must implement authoritative access and atomic storage.
import type {RequestContext} from "../../../app/request-context";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,isCanonicalId} from "../../../platform/ids/canonical-id";
import {normalizeWorkshopCreate,normalizeWorkshopPatch,applyWorkshopPatch,workshopFingerprintInput,type WorkshopFields} from "../domain/mytime-workshop";
export type WorkshopEvent=WorkshopFields&{id:string;status:"SCHEDULED"|"CANCELLED";version:number;createdAt:string;createdBy:string;updatedAt:string;updatedBy:string};
export type WorkshopSurface="HO"|"BO";
export type WorkshopCaller={surface:WorkshopSurface;actorId:string;context:RequestContext};
export type WorkshopCommand={action:"create"|"patch"|"cancel";actorId:string;keyHash:string;fingerprint:string;expectedVersion:number|null;event:WorkshopEvent};
export type WorkshopReceipt={fingerprint:string;eventId:string;committedVersion:number};
export interface WorkshopAuthority {
 authorizeHo(caller:WorkshopCaller,action:"read"|"manage"):Promise<void>;
 authorizeBoRead(caller:WorkshopCaller,centerId:string):Promise<void>;
}
export interface WorkshopReferences {
 requireActiveCenter(caller:WorkshopCaller,id:string):Promise<void>;
 requireActiveMission(caller:WorkshopCaller,id:string):Promise<void>;
 requireActiveSpecialty(caller:WorkshopCaller,id:string):Promise<void>;
 requireActiveStaff(caller:WorkshopCaller,id:string):Promise<void>;
}
export interface WorkshopStore {
 // BO scope must be embedded in SQL, not post-query filtering.
 get(id:string,centerId:string|null):Promise<WorkshopEvent|null>;
 list(centerId:string|null,limit:number,beforeId:string|null):Promise<WorkshopEvent[]>;
 receipt(actorId:string,action:WorkshopCommand["action"],keyHash:string):Promise<WorkshopReceipt|null>;
 // Must atomically guard version/lifecycle, new refs, relation replacement, audit and durable receipt.
 // Stale update must not mutate any row or append audit. Unique receipt race is retried by readback.
 commit(context:RequestContext,command:WorkshopCommand):Promise<void>;
}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Workshop request",category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Workshop action denied",category:"forbidden",httpStatus:403});}
function absent():never{throw new DomainError({code:ErrorCode.NotFound,message:"Workshop not found",category:"not_found",httpStatus:404});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Workshop version or replay conflict",category:"conflict",httpStatus:409});}
function id(value:string){if(!isCanonicalId(value))invalid();return value;}
function version(value:number){if(!Number.isSafeInteger(value)||value<1||value>=Number.MAX_SAFE_INTEGER)invalid();return value;}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
async function receiptKey(key:string){if(typeof key!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(key))invalid();return hash(key);}
export class MyTimeWorkshopService {
 constructor(private readonly store:WorkshopStore,private readonly authority:WorkshopAuthority,private readonly refs:WorkshopReferences,private readonly clock=()=>new Date()){}
 private async permit(caller:WorkshopCaller,action:"read"|"manage",center:string|null){
  id(caller.actorId);
  const actor=caller.context.actor;
  if(caller.surface==="HO"){
   if(actor?.actorType!=="founder"||actor.subject!==caller.actorId)denied();
   await this.authority.authorizeHo(caller,action);return;
  }
  if(caller.surface!=="BO"||action!=="read"||center===null||actor?.actorType!=="user"||actor.actorId!==caller.actorId||actor.support)denied();
  await this.authority.authorizeBoRead(caller,id(center));
 }
 private async requireNewRefs(caller:WorkshopCaller,after:WorkshopFields,before?:WorkshopFields){
  if(after.centerId!==before?.centerId)await this.refs.requireActiveCenter(caller,after.centerId);
  for(const mission of after.missionIds)if(!before?.missionIds.includes(mission))await this.refs.requireActiveMission(caller,mission);
  if(after.specialtyId&&after.specialtyId!==before?.specialtyId)await this.refs.requireActiveSpecialty(caller,after.specialtyId);
  const old=new Set([before?.eventLeadStaffId,before?.academicLeadStaffId,...(before?.otherStaffIds??[])]);
  const next=new Set([after.eventLeadStaffId,after.academicLeadStaffId,...after.otherStaffIds]);
  for(const staff of next)if(staff&&!old.has(staff))await this.refs.requireActiveStaff(caller,staff);
 }
 private async row(eventId:string,center:string|null){
  const found=await this.store.get(id(eventId),center);
  if(!found||(center!==null&&found.centerId!==center))absent();return found;
 }
 async list(caller:WorkshopCaller,center:string|null,opts:{limit?:number;beforeId?:string}={}){
  if(center!==null)id(center);
  const limit=opts.limit??50,before=opts.beforeId===undefined?null:id(opts.beforeId);
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)invalid();
  await this.permit(caller,"read",center);
  const rows=await this.store.list(center,limit+1,before);
  await this.permit(caller,"read",center);
  if(center!==null&&rows.some(r=>r.centerId!==center))denied();
  return {events:rows.slice(0,limit),nextBeforeId:rows.length>limit?rows[limit-1]!.id:null};
 }
 async detail(caller:WorkshopCaller,eventId:string,center:string|null){
  await this.permit(caller,"read",center);const r=await this.row(eventId,center);
  await this.permit(caller,"read",center);return r;
 }
 private async replay(caller:WorkshopCaller,action:WorkshopCommand["action"],keyHash:string,fingerprint:string){
  const r=await this.store.receipt(caller.actorId,action,keyHash);
  if(!r)return null;if(r.fingerprint!==fingerprint)conflict();
  await this.permit(caller,"manage",null);
  return {event:await this.row(r.eventId,null),committedVersion:r.committedVersion,replayed:true};
 }
 private async persist(caller:WorkshopCaller,command:WorkshopCommand){
  await this.permit(caller,"manage",null);
  try{await this.store.commit(caller.context,command);}
  catch(e){const replay=await this.replay(caller,command.action,command.keyHash,command.fingerprint);if(replay)return replay;throw e;}
  const committed=await this.replay(caller,command.action,command.keyHash,command.fingerprint);
  if(!committed)conflict();return {...committed,replayed:false};
 }
 async create(caller:WorkshopCaller,input:{idempotencyKey:string;fields:unknown}){
  await this.permit(caller,"manage",null);
  const fields=normalizeWorkshopCreate(input.fields),keyHash=await receiptKey(input.idempotencyKey),fingerprint=await hash(workshopFingerprintInput("create",null,null,fields));
  const old=await this.replay(caller,"create",keyHash,fingerprint);if(old)return old;
  await this.requireNewRefs(caller,fields);
  const at=this.clock().toISOString(),event:WorkshopEvent={...fields,id:createCanonicalId<"mytime_workshop">(),status:"SCHEDULED",version:1,createdAt:at,createdBy:caller.actorId,updatedAt:at,updatedBy:caller.actorId};
  return this.persist(caller,{action:"create",actorId:caller.actorId,keyHash,fingerprint,expectedVersion:null,event});
 }
 async patch(caller:WorkshopCaller,input:{eventId:string;expectedVersion:number;idempotencyKey:string;fields:unknown}){
  await this.permit(caller,"manage",null);
  const target=id(input.eventId),v=version(input.expectedVersion),fields=normalizeWorkshopPatch(input.fields),keyHash=await receiptKey(input.idempotencyKey),fingerprint=await hash(workshopFingerprintInput("patch",target,v,fields));
  const old=await this.replay(caller,"patch",keyHash,fingerprint);if(old)return old;
  const current=await this.row(target,null);if(current.version!==v||current.status!=="SCHEDULED")conflict();
  const after=applyWorkshopPatch(current,fields);
  await this.requireNewRefs(caller,after,current);
  const event:WorkshopEvent={...current,...after,version:v+1,updatedAt:this.clock().toISOString(),updatedBy:caller.actorId};
  return this.persist(caller,{action:"patch",actorId:caller.actorId,keyHash,fingerprint,expectedVersion:v,event});
 }
 async cancel(caller:WorkshopCaller,input:{eventId:string;expectedVersion:number;idempotencyKey:string}){
  await this.permit(caller,"manage",null);
  const target=id(input.eventId),v=version(input.expectedVersion),keyHash=await receiptKey(input.idempotencyKey),fingerprint=await hash(workshopFingerprintInput("cancel",target,v,{}));
  const old=await this.replay(caller,"cancel",keyHash,fingerprint);if(old)return old;
  const current=await this.row(target,null);if(current.version!==v||current.status!=="SCHEDULED")conflict();
  const event:WorkshopEvent={...current,status:"CANCELLED",version:v+1,updatedAt:this.clock().toISOString(),updatedBy:caller.actorId};
  return this.persist(caller,{action:"cancel",actorId:caller.actorId,keyHash,fingerprint,expectedVersion:v,event});
 }
}
