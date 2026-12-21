import type {AccessService} from "../../modules/access-control/application/access-service";
import type {StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import {gardenClassResponsibility} from "./pinoria-garden-classroom";
// PAP-2947 Sky Garden. Private PA adapter. Host must verify active classroom assignment.
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {executeGardenLifecycle} from "../../modules/pinoria/application/pinoria-garden-lifecycle";
import {resolveAvatarWorldLearner} from "../../modules/pinoria/application/world-avatar-learner-eligibility";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "../bo/bo-transport";

type Action="pot"|"plant"|"replace"|"swap"|"harvest"|"formation";
type Scope={centerId:string;selfId:string;world:string;windowId:string;kind:Action};
type VerifyAssignment=(principal:AccessPrincipal,scope:Readonly<Scope>)=>Promise<Scope & {
 actorId:string;role:"PA";surface:"TOS";assigned:boolean
}>;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid garden request",category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Garden activity unavailable",category:"forbidden",httpStatus:403});}
function id<T extends string>(s:unknown){if(typeof s!=="string")invalid();try{return parseCanonicalId<T>(s);}catch{invalid();}}
function positive(n:unknown){if(typeof n!=="number"||!Number.isSafeInteger(n)||n<1)invalid();return n;}
function slot(v:unknown){if(typeof v!=="string"||!/^[1-4][.][1-5]$/.test(v))invalid();return v;}

export async function dispatchPaGarden(db:D1Database,ctx:RequestContext,principal:AccessPrincipal,request:BoAccessRequest,
 verify:VerifyAssignment,enabled=false,clock=Date.now){
 const route=/^pinoria\/garden\/learners\/([^/]+)\/worlds\/([^/]+)\/execute$/.exec(request.path);
 if(!route||!enabled||ctx.environment!=="staging")return null;
 if(ctx.actor?.actorType!=="user"||ctx.actor.support||principal.userId!==ctx.actor.actorId||principal.externalProvider!=="local_password"||!verify)denied();
 if(request.method!=="POST"||!request.resource||Object.keys(request.resource).join(",")!=="centerId"||
   !request.body||typeof request.body!=="object"||Array.isArray(request.body))invalid();
 const b=request.body as Record<string,unknown>,kind=b.kind,key=request.idempotencyKey?.trim();
 if(kind!=="pot"&&kind!=="plant"&&kind!=="replace"&&kind!=="swap"&&kind!=="harvest"&&kind!=="formation")invalid();
 const allowed=["kind","windowId","worldVersion","version","reason",...(kind==="formation"?["expectedFormation","desired"]:["slot"])];
 if(kind==="plant"||kind==="replace")allowed.push("seed","revision");
 if(kind==="replace"){allowed.push("confirmLoss");if(b.confirmLoss!==true)invalid();}
 if(kind==="pot")allowed.push("potId","revision");
 if(kind==="swap")allowed.push("to");
 if(Object.keys(b).some(k=>!allowed.includes(k))||!key||key.length>160||typeof b.reason!=="string"||!b.reason.trim()||b.reason.length>1000)invalid();
 const centerId=id<"center">(request.resource.centerId),selfId=id<"pinoria_self">(route[1]),world=id<"pinoria_world_instance">(route[2]);
 const windowId=id<"garden_window">(b.windowId);
 const base={world,worldVersion:positive(b.worldVersion),version:positive(b.version),key,reason:b.reason.trim()};
 let command:Parameters<typeof executeGardenLifecycle>[3];
 if(kind==="formation"){
  const expectedFormation=b.expectedFormation;
  if(typeof expectedFormation!=="number"||!Number.isSafeInteger(expectedFormation)||expectedFormation<0||!Array.isArray(b.desired)||b.desired.length>4)invalid();
  const desired=b.desired.map((row:unknown)=>{
   if(!row||typeof row!=="object"||Object.keys(row).sort().join(",")!=="expertId,lane")invalid();
   const entry=row as Record<string,unknown>;
   return {lane:positive(entry.lane),expertId:id<"pinoria_garden_item">(entry.expertId)};
  });
  command={...base,kind,expectedFormation,desired};
 }else{
  const location=slot(b.slot);
  if(kind==="pot"&&b.potId===null&&b.revision!==null)invalid();
  command=kind==="pot"?{...base,kind,slot:location,potId:b.potId===null?null:id<"pinoria_garden_item">(b.potId),revision:b.potId===null?null:positive(b.revision)}:kind==="swap"?{...base,kind,slot:location,to:slot(b.to)}:kind==="harvest"?{...base,kind,slot:location}:
   {...base,kind,slot:location,seed:id<"pinoria_garden_item">(b.seed),revision:positive(b.revision),confirmLoss:kind==="replace"};
 }
 const target=Object.freeze({centerId,selfId,world,windowId,kind});
 async function authorize(){
  const a=await verify(principal,target);
  if(!a||a.assigned!==true||a.role!=="PA"||a.surface!=="TOS"||a.actorId!==principal.userId||
    a.centerId!==centerId||a.selfId!==selfId||a.world!==world||a.windowId!==windowId||a.kind!==kind)denied();
  return {...a,activity:true};
 }
 await authorize();
 const subject=await resolveAvatarWorldLearner(db,selfId,centerId);
 try{
  const data=await executeGardenLifecycle(db,ctx,subject,command,authorize,clock);
  return {status:200,body:{data}};
 }catch(error){
  if(error instanceof DomainError)throw error;
  if(error instanceof Error&&/GARDEN_ACTIVITY_DENIED/.test(error.message))denied();
  if(error instanceof Error&&/GARDEN_|CHECK constraint failed|UNIQUE constraint failed/.test(error.message))
   throw new DomainError({code:ErrorCode.Conflict,message:"Refresh garden and verify the selected plant",category:"conflict",httpStatus:409});
  throw error;
 }
}

export async function dispatchGardenPasswordRequest(db:D1Database,ctx:RequestContext,access:AccessService,
 principal:AccessPrincipal,proof:StaffMemberAccessProof|null,request:Pick<BoAccessRequest,"method"|"path"|"body"|"idempotencyKey">){
 if(ctx.environment!=="staging"||!/^pinoria\/garden\/learners\/[^/]+\/worlds\/[^/]+\/execute$/.test(request.path))return null;
 if(!request.body||typeof request.body!=="object"||Array.isArray(request.body))invalid();
 const {centerId:rawCenter,runningClassId:rawClass,teachingContextKey,...body}=request.body as Record<string,unknown>;
 const centerId=id<"center">(rawCenter),runningClassId=id<"running_class">(rawClass);
 if(typeof teachingContextKey!=="string"||!teachingContextKey.trim())invalid();
 return dispatchPaGarden(db,ctx,principal,{...request,resource:{centerId},body},async(user,scope)=>{
  const duty=await gardenClassResponsibility(db,access,user,proof,{
   centerId,runningClassId,teachingContextKey,selfId:id<"pinoria_self">(scope.selfId)
  });
  if(duty!=="TEACHER"&&duty!=="TEACHING_ASSISTANT")denied();
  return {...scope,actorId:user.userId,role:"PA",surface:"TOS",assigned:true};
 },true);
}
