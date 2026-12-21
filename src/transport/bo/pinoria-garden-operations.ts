// PAP-2946 Sky Garden. Private adapter, inactive until the BO host registers Garden permissions.
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {gardenActivities} from "../../modules/pinoria/application/pinoria-garden-activity";
import {executeGardenFoundationCommand,readGardenFoundation,type GardenFoundationCommand} from "../../modules/pinoria/application/pinoria-garden-foundation-command-service";
import {resolveAvatarWorldLearner} from "../../modules/pinoria/application/world-avatar-learner-eligibility";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "./bo-transport";

type Permission="read"|"window"|"INIT"|"GRANT"|"UNLOCK";
type Check=(principal:AccessPrincipal,center:CanonicalId<"center">,action:Permission,self?:CanonicalId<"pinoria_self">)=>Promise<{
 role:"Manager"|"Founder";centerId:string;actorId:string;surface:"BO"
}>;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Garden operation",category:"validation",httpStatus:400});}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Garden operation denied",category:"forbidden",httpStatus:403});}
function id<T extends string>(v:unknown){if(typeof v!=="string")invalid();try{return parseCanonicalId<T>(v);}catch{invalid();}}
function numeric(n:unknown,min=1){if(typeof n!=="number"||!Number.isSafeInteger(n)||n<min)invalid();return n;}
export async function dispatchGardenOperations(db:D1Database,ctx:RequestContext,principal:AccessPrincipal,req:BoAccessRequest,check:Check,enabled=false){
 const match=/^pinoria\/garden\/(activities|learners\/([^/]+)\/worlds\/([^/]+))$/.exec(req.path);
 if(!enabled||ctx.environment!=="staging"||!match)return null;
 if(!check||principal.externalProvider!=="local_password"||ctx.actor?.actorType!=="user"||ctx.actor.support||principal.userId!==ctx.actor.actorId)denied();
 if(!req.resource||Object.keys(req.resource).join(",")!=="centerId")invalid();
 const center=id<"center">(req.resource.centerId);
 const self=match[2]?id<"pinoria_self">(match[2]):undefined;
 const auth=async(action:Permission)=>{
  const proof=await check(principal,center,action,self);
  if(proof?.surface!=="BO"||proof.actorId!==principal.userId||proof.centerId!==center||!["Founder","Manager"].includes(proof.role))denied();
  return proof;
 };
 const ok=(data:unknown)=>({status:200,body:{data}});
 const api=gardenActivities(db,ctx,mode=>auth(mode==="read"?"read":"window"));
 if(req.method==="GET"){
  if(!self)return ok(await api.list());
  await auth("read");
  const subject=await resolveAvatarWorldLearner(db,self,center);
  return ok(await readGardenFoundation(db,ctx,subject,id<"pinoria_world_instance">(match[3]),()=>auth("read")));
 }
 if(req.method!=="POST"||!req.body||typeof req.body!=="object"||Array.isArray(req.body))invalid();
 const b=req.body as Record<string,unknown>,reason=b.reason,requestKey=req.idempotencyKey?.trim();
 if(!requestKey||requestKey.length>160||typeof reason!=="string"||!reason.trim()||reason.length>1000)invalid();
 const only=(...allow:string[])=>{if(Object.keys(b).some(k=>!allow.includes(k)))invalid();};
 try{
  if(!self){
   if(typeof b.enabled!=="boolean")invalid();
   only("reason","rootId","revision","expected","enabled",...(b.enabled?["startMs","endMs"]:[]));
   const base={reason,requestKey,rootId:id<"garden_root">(b.rootId),revision:numeric(b.revision),expected:numeric(b.expected,0)};
   return ok(await api.change(b.enabled?{...base,enabled:true,startMs:numeric(b.startMs,0),endMs:b.endMs==null?null:numeric(b.endMs)}:{...base,enabled:false}));
  }
  const kind=b.kind;
  if(kind!=="INIT"&&kind!=="GRANT"&&kind!=="UNLOCK")invalid();
  only("reason","kind","worldVersion","expectedVersion",...(kind==="GRANT"?["itemId","itemRevision","quantity"]:kind==="UNLOCK"?["lane","slot"]:[]));
  await auth(kind);
  const subject=await resolveAvatarWorldLearner(db,self,center);
  const base={reason,worldInstanceId:id<"pinoria_world_instance">(match[3]),worldVersion:numeric(b.worldVersion),expectedVersion:numeric(b.expectedVersion,0)};
  const command:GardenFoundationCommand=kind==="GRANT"?{...base,kind,itemId:id<"pinoria_garden_item">(b.itemId),itemRevision:numeric(b.itemRevision),quantity:numeric(b.quantity)}:
    kind==="UNLOCK"?{...base,kind,lane:numeric(b.lane),slot:numeric(b.slot,0)}:{...base,kind};
  return ok(await executeGardenFoundationCommand(db,ctx,subject,command,requestKey,()=>auth(kind)));
 }catch(error){
  if(error instanceof DomainError)throw error;
  if(error instanceof Error&&/GARDEN_WINDOW_INVALID/.test(error.message))invalid();
  if(error instanceof Error&&/GARDEN_(WINDOW|STALE_WINDOW|CENTER|ACTIVITY_REQUIRED)/.test(error.message))
   throw new DomainError({code:ErrorCode.Conflict,message:"Refresh Garden activity",category:"conflict",httpStatus:409});
  throw error;
 }
}
