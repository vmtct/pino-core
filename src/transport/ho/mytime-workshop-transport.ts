// PAP-2163 / PAP-2171: private HO/BO event endpoints, never public or TOS.
import type {RequestContext,FounderActorContext} from "../../app/request-context";
import {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {CenterService} from "../../modules/center/application/center-service";
import {D1CenterRepository} from "../../modules/center/infrastructure/d1/center-repository";
import {MyTimeWorkshopService,type WorkshopCaller,type WorkshopEvent} from "../../modules/learning-mission/application/mytime-workshop-service";
import {D1MyTimeWorkshopStore} from "../../modules/learning-mission/application/mytime-workshop-store";
import {WorkshopAccessAdapter,WorkshopReferenceAdapter,workshopFounderPrincipal} from "./mytime-workshop-authority";
import {projectWorkshopRows,readWorkshopHistory} from "./mytime-workshop-projection";
import {dispatchBoWorkshopParticipation,dispatchFounderWorkshopParticipation} from "./mytime-workshop-participation-transport";
import type {FounderRequest} from "../founder/founder-transport";
import type {BoAccessRequest} from "../bo/bo-transport";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
const BASE="learning/mytime-workshops";
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Workshop request",category:"validation",httpStatus:400});}
function unsupported():never{throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Workshop operation not allowed",category:"validation",httpStatus:405});}
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"Workshop changed while reading",category:"conflict",httpStatus:409});}
function uid(v:unknown):string{if(typeof v!=="string"||!isCanonicalId(v))invalid();return v;}
function body(v:unknown):Record<string,unknown>{if(!v||typeof v!=="object"||Array.isArray(v))invalid();return v as Record<string,unknown>;}
function key(req:FounderRequest|BoAccessRequest){if(typeof req.idempotencyKey!=="string")invalid();return req.idempotencyKey;}
function parse(req:FounderRequest|BoAccessRequest){
 const raw=req.path.replace(/^\/+/, ""),path=raw.split("?")[0]!;
 if(path!==BASE&&!path.startsWith(BASE+"/"))return null;
 const url=new URL(raw,"https://local.invalid/");
 if(url.pathname!=="/"+path||url.hash)invalid();
 const tail=path===BASE?"":path.slice(BASE.length+1),method=req.method.toUpperCase();
 return {url,tail,method};
}
function query(url:URL,allowed:string[]){for(const k of url.searchParams.keys())if(!allowed.includes(k)||url.searchParams.getAll(k).length!==1)invalid();}
function limit(url:URL){const n=url.searchParams.get("limit");if(n===null)return 50;if(!/^[1-9][0-9]{0,2}$/.test(n)||Number(n)>100)invalid();return Number(n);}
function before(url:URL){const v=url.searchParams.get("beforeId");return v===null?null:uid(v);}
function noGetBody(req:FounderRequest|BoAccessRequest){if(req.body!==undefined&&req.body!==null)invalid();}
function build(env:Env,principal:AccessPrincipal){
 const access=new AccessService(env.DB),authority=new WorkshopAccessAdapter(access,principal),refs=new WorkshopReferenceAdapter(env.DB,access,principal,authority),store=new D1MyTimeWorkshopStore(env.DB);
 return {authority,refs,store,svc:new MyTimeWorkshopService(store,authority,refs)};
}
type Built=ReturnType<typeof build>;
async function detailProjection(env:Env,b:Built,caller:WorkshopCaller,center:string|null,id:string){
 const event=await b.svc.detail(caller,id,center),[dto]=await projectWorkshopRows(env.DB,[event]);
 const after=await b.svc.detail(caller,id,center);if(after.version!==event.version)conflict();return dto;
}
async function read(env:Env,b:Built,caller:WorkshopCaller,center:string|null,route:NonNullable<ReturnType<typeof parse>>,req:FounderRequest|BoAccessRequest){
 noGetBody(req);const {tail,url}=route,scope=caller.surface==="BO"?["centerId"]:[];
 if(!tail){
  query(url,[...scope,"limit","beforeId"]);const cursor=before(url);
  const data=await b.svc.list(caller,center,{limit:limit(url),...(cursor?{beforeId:cursor}:{})});
  const events=await projectWorkshopRows(env.DB,data.events);
  // Recheck entitlement even for the empty page; never return stale cross-Center projections.
  if(center!==null)await b.authority.authorizeBoRead(caller,center);else await b.authority.authorizeHo(caller,"read");
  const latest=await Promise.all(data.events.map(e=>b.store.get(e.id,center)));
  if(latest.some((r,i)=>!r||r.version!==data.events[i]?.version))conflict();
  return {status:200,body:{data:{events,nextBeforeId:data.nextBeforeId,scopeCenterId:center}}};
 }
 const m=/^([0-9a-f-]{36})(\/history)?$/.exec(tail);if(!m)unsupported();
 const id=uid(m[1]);
 if(m[2]){
  query(url,[...scope,"limit","beforeId"]);const event=await b.svc.detail(caller,id,center);
  const data=await readWorkshopHistory(env.DB,event,caller,limit(url),before(url));
  const latest=await b.svc.detail(caller,id,center);if(latest.version!==event.version)conflict();
  return {status:200,body:{data}};
 }
 query(url,scope);return {status:200,body:{data:await detailProjection(env,b,caller,center,id)}};
}
async function commandReply(env:Env,b:Built,caller:WorkshopCaller,r:{event:WorkshopEvent;committedVersion:number;replayed:boolean},status:number){
 return {status:r.replayed?200:status,body:{data:{...r,event:await detailProjection(env,b,caller,null,r.event.id)}}};
}
export async function dispatchFounderWorkshop(env:Env,req:FounderRequest,actor:FounderActorContext,ctx:RequestContext){
 const participation=await dispatchFounderWorkshopParticipation(env,req,actor,ctx);if(participation)return participation;
 const route=parse(req);if(!route)return null;
 const caller:WorkshopCaller={surface:"HO",actorId:uid(actor.subject),context:ctx},principal=await workshopFounderPrincipal(env.DB,caller),b=build(env,principal);
 const {method,url,tail}=route;
 if(method==="GET"&&tail.startsWith("lookup/")){
  noGetBody(req);query(url,["search","limit","offset"]);const kind=tail.slice(7);
  if(kind!=="centers"&&kind!=="missions"&&kind!=="specialties"&&kind!=="staff")unsupported();
  const raw=url.searchParams.get("offset")??"0";if(!/^\d{1,6}$/.test(raw))invalid();
  return {status:200,body:{data:await b.refs.lookup(caller,kind,url.searchParams.get("search")??"",limit(url),Number(raw))}};
 }
 if(method==="GET")return read(env,b,caller,null,route,req);
 query(url,[]);
 if(method==="POST"&&!tail)return commandReply(env,b,caller,await b.svc.create(caller,{idempotencyKey:key(req),fields:body(req.body)}),201);
 if(method==="PATCH"&&/^[0-9a-f-]{36}$/.test(tail)){
  const {expectedVersion,...fields}=body(req.body);if(typeof expectedVersion!=="number")invalid();
  return commandReply(env,b,caller,await b.svc.patch(caller,{eventId:uid(tail),expectedVersion,fields,idempotencyKey:key(req)}),200);
 }
 const cancel=/^([0-9a-f-]{36})\/cancel$/.exec(tail);
 if(method==="POST"&&cancel){
  const input=body(req.body);if(Object.keys(input).length!==1||typeof input.expectedVersion!=="number")invalid();
  return commandReply(env,b,caller,await b.svc.cancel(caller,{eventId:uid(cancel[1]),expectedVersion:input.expectedVersion,idempotencyKey:key(req)}),200);
 }
 unsupported();
}
export async function dispatchBoWorkshop(env:Env,ctx:RequestContext,principal:AccessPrincipal,req:BoAccessRequest){
 const participation=await dispatchBoWorkshopParticipation(env,ctx,principal,req);if(participation)return participation;
 const route=parse(req);if(!route)return null;
 const {method,url,tail}=route;if(method!=="GET"||tail.startsWith("lookup/"))unsupported();
 const center=uid(url.searchParams.get("centerId"));
 if(req.resource&&(req.resource.centerId!==center||req.resource.pathId!==undefined||req.resource.runningClassId!==undefined))invalid();
 const caller:WorkshopCaller={surface:"BO",actorId:principal.userId,context:ctx},b=build(env,principal);
 await b.authority.authorizeBoRead(caller,center);
 await new CenterService(new D1CenterRepository(env.DB)).requireActiveCenter(parseCanonicalId<"center">(center));
 return read(env,b,caller,center,route,req);
}
