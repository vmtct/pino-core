// PAP-2240 / Private BO + Founder HO Participation read and BO command routes.
import type {RequestContext,FounderActorContext} from "../../app/request-context";
import {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {MyTimeWorkshopParticipationService,type ParticipationCaller} from "../../modules/learning-mission/application/mytime-workshop-participation-service";
import {D1MyTimeWorkshopParticipationStore} from "../../modules/learning-mission/application/mytime-workshop-participation-store";
import {D1MyTimeWorkshopStore} from "../../modules/learning-mission/application/mytime-workshop-store";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {workshopFounderPrincipal} from "./mytime-workshop-authority";
import {WorkshopParticipationAccessAdapter} from "./mytime-workshop-participation-authority";
import type {FounderRequest} from "../founder/founder-transport";
import type {BoAccessRequest} from "../bo/bo-transport";

const BASE="learning/mytime-participations";
const WORKSHOP_BASE="learning/mytime-workshops";
type Request=FounderRequest|BoAccessRequest;
type Route={url:URL;path:string;method:string;tail:string};
function invalid(field?:string):never{
  const base={code:ErrorCode.InvalidInput,message:"Invalid Participation request",category:"validation" as const,httpStatus:400};
  throw new DomainError(field?{...base,details:{field}}:base);
}
function unsupported():never{
  throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Participation operation not allowed",category:"validation",httpStatus:405});
}
function parse(req:Request,base:string):Route|null{
  const raw=req.path.replace(/^\/+/,""),path=raw.split("?")[0]!;
  if(path!==base&&!path.startsWith(base+"/")) return null;
  const url=new URL(raw,"https://local.invalid/");
  if(url.pathname!=="/"+path||url.hash) invalid("path");
  return {url,path,method:req.method.toUpperCase(),tail:path===base?"":path.slice(base.length+1)};
}
function parseDirectory(req:Request):Route|null{
  return parse(req,BASE);
}
function parseNestedCreate(req:BoAccessRequest):{route:Route;eventId:string}|null{
  const route=parse(req,WORKSHOP_BASE);
  if(!route)return null;
  const match=/^([0-9a-f-]{36})\/participations$/.exec(route.tail);
  if(!match)return null;
  if(!match[1]||!isCanonicalId(match[1])) invalid("eventId");
  return {route,eventId:match[1]};
}
function uid(value:unknown,field:string):string{
  if(typeof value!=="string"||!isCanonicalId(value)) invalid(field);
  return value;
}
function requestBody(req:Request):Record<string,unknown>{
  if(!req.body||typeof req.body!=="object"||Array.isArray(req.body)) invalid("body");
  return req.body as Record<string,unknown>;
}
function noBody(req:Request){
  if(req.body!==undefined&&req.body!==null) invalid("body");
}
function query(url:URL,allowed:readonly string[]){
  for(const key of url.searchParams.keys()){
    if(!allowed.includes(key)||url.searchParams.getAll(key).length!==1) invalid("query");
  }
}
function center(url:URL):string{
  const value=url.searchParams.get("centerId");
  if(value===null) invalid("centerId");
  return uid(value,"centerId");
}
function pageLimit(url:URL):number{
  const value=url.searchParams.get("limit");
  if(value===null)return 50;
  if(!/^[1-9][0-9]{0,2}$/.test(value)||Number(value)>100) invalid("limit");
  return Number(value);
}
function beforeId(url:URL):string|null{
  const value=url.searchParams.get("beforeId");
  return value===null?null:uid(value,"beforeId");
}
function build(env:Env,principal:AccessPrincipal){
  const authority=new WorkshopParticipationAccessAdapter(new AccessService(env.DB),principal);
  const store=new D1MyTimeWorkshopParticipationStore(env.DB);
  const events=new D1MyTimeWorkshopStore(env.DB);
  return {service:new MyTimeWorkshopParticipationService(store,events,authority)};
}
export async function dispatchFounderWorkshopParticipation(env:Env,req:FounderRequest,actor:FounderActorContext,context:RequestContext){
  const route=parseDirectory(req);
  if(!route)return null;
  const caller:ParticipationCaller={surface:"HO",actorId:uid(actor.subject,"founderId"),context};
  const principal=await workshopFounderPrincipal(env.DB,caller);
  const {service}=build(env,principal);
  if(route.method!=="GET") unsupported();
  noBody(req);
  if(!route.tail){
    query(route.url,["limit","beforeId"]);
    const cursor=beforeId(route.url);
    const result=await service.list(caller,null,{limit:pageLimit(route.url),...(cursor?{beforeId:cursor}:{})});
    return {status:200,body:{data:result}};
  }
  const detail=/^([0-9a-f-]{36})(?:\/(usages))?$/.exec(route.tail);
  if(!detail) unsupported();
  query(route.url,[]);
  const result=await service.detail(caller,uid(detail[1],"participationId"),null);
  if(detail[2]==="usages") return {status:200,body:{data:{usages:result.usages}}};
  return {status:200,body:{data:result}};
}
export async function dispatchBoWorkshopParticipation(env:Env,context:RequestContext,principal:AccessPrincipal,req:BoAccessRequest){
  const nestedCreate=parseNestedCreate(req),route=nestedCreate?.route??parseDirectory(req);
  if(!route)return null;
  const centerId=center(route.url);
  query(route.url,route.path.startsWith(WORKSHOP_BASE)?["centerId"]:["centerId","eventId","limit","beforeId"]);
  if(req.resource&&(req.resource.centerId!==centerId||req.resource.pathId!==undefined||req.resource.runningClassId!==undefined)) invalid("resource");
  const caller:ParticipationCaller={surface:"BO",actorId:principal.userId,context};
  const {service}=build(env,principal);
  if(nestedCreate){
    if(route.method!=="POST") unsupported();
    const result=await service.create(caller,{eventId:nestedCreate.eventId,centerId,idempotencyKey:req.idempotencyKey??"",body:requestBody(req)});
    return {status:result.replayed?200:201,body:{data:result}};
  }
  if(!route.tail){
    if(route.method!=="GET") unsupported();
    noBody(req);
    const eventId=route.url.searchParams.get("eventId");
    const result=await service.list(caller,centerId,{
      ...(eventId===null?{}:{eventId:uid(eventId,"eventId")}),
      limit:pageLimit(route.url),...(beforeId(route.url)?{beforeId:beforeId(route.url)!}:{}),
    });
    return {status:200,body:{data:{...result,scopeCenterId:centerId}}};
  }
  const usageRoute=/^([0-9a-f-]{36})\/usages$/.exec(route.tail);
  if(usageRoute){
    const participationId=uid(usageRoute[1],"participationId");
    if(route.method==="GET"){
      noBody(req);
      query(route.url,["centerId"]);
      const result=await service.detail(caller,participationId,centerId);
      return {status:200,body:{data:{usages:result.usages}}};
    }
    if(route.method==="POST"){
      query(route.url,["centerId"]);
      const result=await service.recordUsage(caller,{participationId,centerId,idempotencyKey:req.idempotencyKey??"",body:requestBody(req)});
      return {status:result.replayed?200:201,body:{data:result}};
    }
    unsupported();
  }
  const detail=/^([0-9a-f-]{36})$/.exec(route.tail);
  if(!detail||route.method!=="GET") unsupported();
  noBody(req);
  query(route.url,["centerId"]);
  const result=await service.detail(caller,uid(detail[1],"participationId"),centerId);
  return {status:200,body:{data:result}};
}