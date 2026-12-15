/** PAP-2153: selected-Center contract; caller supplies canonical ACL only for admitted password sessions. */
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {BoAccessRequest} from "./bo-transport";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import {resolveAvatarWorldLearner} from "../../modules/pinoria/application/world-avatar-learner-eligibility";
import {executeAvatarWorldCommand,type AvatarWorldCommand} from "../../modules/pinoria/application/world-avatar-command-service";
import {readAvatarWorld} from "../../modules/pinoria/application/world-avatar-read-service";
import {PinoriaSelfSetService} from "../../modules/pinoria/application/pinoria-self-set-service";
import {readStableWorldFrame} from "../../modules/pinoria/application/world-avatar-stable-frame";
import {parseWorldMediaBinding} from "./world-avatar-preview-binding";
import {readAuthorizedWorldFrameMedia} from "./world-avatar-preview-media";
type WorldPermission="pinoria.world.avatar.view"|"pinoria.world.avatar.grant"|"pinoria.world.avatar.configure"|"pinoria.world.avatar.set_live";
type WorldAuthorize=(principal:AccessPrincipal,key:WorldPermission,scope:{centerId:CanonicalId<"center">})=>Promise<void>;
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid selected-Center Avatar World request",category:"validation",httpStatus:400})}
function denied():never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Avatar World access denied",category:"forbidden",httpStatus:403})}
function id<T extends string>(v:unknown):CanonicalId<T>{if(typeof v!=="string")invalid();try{return parseCanonicalId<T>(v)}catch{invalid()}}
export function parseAvatarWorldCommand(raw:unknown):AvatarWorldCommand{
 if(!raw||typeof raw!=="object"||Array.isArray(raw))invalid();
 const b=raw as Record<string,unknown>;
 if(!Number.isSafeInteger(b.expectedVersion)||Number(b.expectedVersion)<1||Number(b.expectedVersion)>=Number.MAX_SAFE_INTEGER-1)invalid();
 const expectedVersion=Number(b.expectedVersion);
 const exact=(keys:string[])=>{if(Object.keys(b).sort().join(",")!==keys.sort().join(","))invalid()};
 switch(b.kind){
  case "grant":exact(["kind","worldId","expectedVersion","label"]);if(typeof b.label!=="string"||!b.label.trim()||b.label.trim().length>180)invalid();return {kind:"grant",worldId:id<"pinoria_world">(b.worldId),expectedVersion,label:b.label.trim()};
  case "live":exact(["kind","instanceId","expectedVersion"]);return {kind:"live",instanceId:id<"pinoria_world_instance">(b.instanceId),expectedVersion};
  case "scene":exact(["kind","instanceId","expectedVersion","sceneId","accessible"]);if(typeof b.accessible!=="boolean")invalid();return {kind:"scene",instanceId:id<"pinoria_world_instance">(b.instanceId),expectedVersion,sceneId:id<"pinoria_world_scene">(b.sceneId),accessible:b.accessible};
  case "layer":exact(["kind","instanceId","expectedVersion","layerId","unlocked"]);if(typeof b.unlocked!=="boolean")invalid();return {kind:"layer",instanceId:id<"pinoria_world_instance">(b.instanceId),expectedVersion,layerId:id<"pinoria_world_scene_layer">(b.layerId),unlocked:b.unlocked};
  default:invalid();
 }
}
/** Presentation-only capability projection; the dispatcher must still authorize every command. */
export async function projectAvatarWorldCapabilities(principal:AccessPrincipal,scope:{centerId:CanonicalId<"center">},authorizeWorld:WorldAuthorize){
 const allowed=async(key:WorldPermission)=>{
  try{await authorizeWorld(principal,key,scope);return true;}
  catch(error){if(error instanceof DomainError&&error.code===ErrorCode.AccessPermissionDenied&&error.httpStatus===403)return false;throw error;}
 };
 return {grant:await allowed("pinoria.world.avatar.grant"),configure:await allowed("pinoria.world.avatar.configure"),setLive:await allowed("pinoria.world.avatar.set_live")};
}
export async function dispatchAvatarWorldScoped(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest,authorizeWorld?:WorldAuthorize){
 const match=/^pinoria\/avatars\/([a-f0-9-]{36})\/world(\/commands|\/preview(?:\/media)?)?$/.exec(request.path);
 if(!match)return null;
 if(!authorizeWorld||principal.externalProvider!=="local_password"||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support)denied();
 if(!request.resource||Object.keys(request.resource).join(",")!=="centerId")invalid();
 const centerId=id<"center">(request.resource.centerId),selfId=id<"pinoria_self">(match[1]),scope={centerId};
 const method=request.method.toUpperCase();
 const isCommand=match[2]==="/commands",preview=match[2]==="/preview",media=match[2]==="/preview/media";
 if(isCommand?method!=="POST":method!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported method",category:"validation",httpStatus:405});
 const command=isCommand?parseAvatarWorldCommand(request.body):null;
 const binding=media?parseWorldMediaBinding(request.body,selfId,centerId):null;
 if(!command&&!media&&request.body!==undefined)invalid();
 if((preview||media)&&request.idempotencyKey!==undefined)invalid();
 const permission:WorldPermission=command?.kind==="grant"?"pinoria.world.avatar.grant":command?.kind==="live"?"pinoria.world.avatar.set_live":"pinoria.world.avatar.configure";
 const authorize=async()=>{await access.validatePrincipal(principal);await access.authorizeSurface(principal,"BO",scope);
  await access.authorize(principal,"pinoria.avatar.directory.view",scope);await access.authorize(principal,"pinoria.self.loadout.view",scope);
  await authorizeWorld(principal,"pinoria.world.avatar.view",scope);if(command)await authorizeWorld(principal,permission,scope);
 };
 await authorize();
 const subject=await resolveAvatarWorldLearner(env.DB,selfId,centerId);
 if(preview||media){
  const service=new PinoriaSelfSetService(env.DB);
  const authorizePreview=async()=>{
   await authorize();
   const current=await resolveAvatarWorldLearner(env.DB,selfId,centerId);
   if(current.studentProfileId!==subject.studentProfileId||current.personId!==subject.personId||
      current.selfVersion!==subject.selfVersion||current.affiliationVersion!==subject.affiliationVersion)denied();
  };
  const read=async()=>{
   await authorizePreview();
   const snapshot=await service.read(selfId,centerId);
   if(snapshot.selfId!==selfId||snapshot.selfVersion!==subject.selfVersion)denied();
   await authorizePreview();
   return snapshot;
  };
  if(binding){const data=await readAuthorizedWorldFrameMedia(binding,centerId,read,authorizePreview,env.MEDIA);return {status:200,body:{data}};}
  const data=await readStableWorldFrame(read,centerId);
  if(!data)throw new DomainError({code:ErrorCode.NotFound,message:"World Avatar frame unavailable; refresh",category:"not_found",httpStatus:404});
  await authorizePreview();
  return {status:200,body:{data}};
 }
 if(!command){const data=await readAvatarWorld(env.DB,subject,authorize);const capabilities=await projectAvatarWorldCapabilities(principal,scope,authorizeWorld);await authorize();return {status:200,body:{data:{...data,capabilities}}};}
 const key=request.idempotencyKey?.trim();if(!key||key.length>200)invalid();
 await authorize();
 const receipt=await executeAvatarWorldCommand(env.DB,context,subject,command,key);
 return {status:command.kind==="grant"?201:200,body:{data:receipt}};
}
