/** PAP-1379: Founder-approved Staging Cần Thơ TV avatar presentation.
 * Authenticated Center-scoped published viewer + currently active exact presence.
 * No arbitrary Self, catalog, Gift, raw storage key, write or Production admission.
 */
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { RequestContext } from "../../app/request-context";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { PinoriaPresenceService } from "../../modules/pinoria/application/pinoria-presence-service";
import { PinoriaItemService } from "../../modules/pinoria/application/pinoria-item-service";
import {readBoundAlternate,captureTvAvatarV2,readStableTvAvatarV2,readAuthorizedTvCloseEye} from "../../modules/pinoria/application/pinoria-tv-avatar-v2";
import { PinoriaSelfSetService } from "../../modules/pinoria/application/pinoria-self-set-service";
import { readTvPresenceAvatarFrame, hasTvPresenceAvatarSource, type TvPresenceAvatarScope } from "../../modules/pinoria/application/pinoria-tv-presence-avatar-frame";
import { PinoriaTvProjectionPolicyService } from "../../modules/pinoria/application/pinoria-tv-projection-policy-service";
import { PinoriaTvLogicalVisibilityService } from "../../modules/pinoria/application/pinoria-tv-logical-visibility-service";
import { readHouseAmbientInstance } from "../../modules/pinoria/application/pinoria-tv-published-policy-read";
import { parseHouseAmbientInstanceRef } from "../../modules/pinoria/domain/house-ambient-instance-ref";
import { SELF_EQUIPMENT_SLOTS } from "../../modules/pinoria/domain/pinoria-self-loadout-rules";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { readAuthorizedWorldFrameMedia } from "../bo/world-avatar-preview-media";
import type { TosLearningRequest } from "./tos-transport";

export const TV_AVATAR_FRAME="pinoria/tv-policies/house-ambient/avatar-frame";
export const TV_AVATAR_MEDIA="pinoria/tv-policies/house-ambient/avatar-frame/media";
export const TV_AVATAR_FRAME_V2=TV_AVATAR_FRAME+"/v2";
export const TV_AVATAR_MEDIA_V2=TV_AVATAR_FRAME_V2+"/media";
type Slot=typeof SELF_EQUIPMENT_SLOTS[number];
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"TV avatar viewer denied",category:"forbidden",httpStatus:403});};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact TV presence and frame required",category:"validation",httpStatus:400});};
const unavailable=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:"Current TV avatar unavailable",category:"not_found",httpStatus:404});};
type Parsed={scope:TvPresenceAvatarScope;policyRef:string;version?:2;media:null|{fingerprint:string;slot:Slot;variant?:"DEFAULT"|"CLOSE_EYE"|"HEAD_FRONT"|"HEAD_BACK"}};
export function parseTvPresenceAvatar(request:TosLearningRequest):Parsed|null {
 const path=request.path.replace(/^\/+|\/+$/g,"");
 const v2=path===TV_AVATAR_FRAME_V2||path===TV_AVATAR_MEDIA_V2;
 const media=path===TV_AVATAR_MEDIA||path===TV_AVATAR_MEDIA_V2;
 if(path!==TV_AVATAR_FRAME&&path!==TV_AVATAR_MEDIA&&!v2)return null;
 if(request.method.toUpperCase()!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"TV avatar is read only",category:"validation",httpStatus:405});
 if(request.idempotencyKey!==undefined||!request.body||typeof request.body!=="object"||Array.isArray(request.body))return invalid();
 const q=request.body as Record<string,unknown>,keys=["centerId","policyRef","selfId","actorType","sourceType","sourceId",...(media?["fingerprint","slot",...(v2?["variant"]:[])]:[])];
 if(Object.keys(q).length!==keys.length||Object.keys(q).some(k=>!keys.includes(k))||
  typeof q.centerId!=="string"||!isCanonicalId(q.centerId)||typeof q.selfId!=="string"||!isCanonicalId(q.selfId)||
  typeof q.sourceId!=="string"||!isCanonicalId(q.sourceId)||typeof q.policyRef!=="string")return invalid();
 if(parseHouseAmbientInstanceRef(q.policyRef)?.centerId!==q.centerId)return denied();
 if(!((q.actorType==="LEARNER"&&q.sourceType==="STUDENT_VISIT")||(q.actorType==="STAFF"&&q.sourceType==="TIMEKEEPING_SESSION")))return invalid();
 const scope:TvPresenceAvatarScope={centerId:parseCanonicalId<"center">(q.centerId),selfId:parseCanonicalId<"pinoria_self">(q.selfId),sourceId:parseCanonicalId(q.sourceId),actorType:q.actorType,sourceType:q.sourceType};
 if(!media)return{scope,policyRef:q.policyRef,...(v2?{version:2 as const}:{}),media:null};
 if(typeof q.fingerprint!=="string"||!/^[0-9a-f]{64}$/.test(q.fingerprint)||typeof q.slot!=="string"||!(SELF_EQUIPMENT_SLOTS as readonly string[]).includes(q.slot))return invalid();
 if(v2&&!(q.variant==="DEFAULT"||((q.variant==="HEAD_FRONT"||q.variant==="HEAD_BACK")&&q.slot==="HEADWEAR")||(q.variant==="CLOSE_EYE"&&q.slot==="FACE")))return invalid();
 return{scope,policyRef:q.policyRef,...(v2?{version:2 as const}:{}),media:{fingerprint:q.fingerprint,slot:q.slot as Slot,...(v2?{variant:q.variant as "DEFAULT"|"CLOSE_EYE"|"HEAD_FRONT"|"HEAD_BACK"}:{})}};
}
export async function dispatchTvPresenceAvatar(env:Env,context:RequestContext,access:Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize">,principal:AccessPrincipal,request:TosLearningRequest):Promise<{status:number;body:unknown}|null>{
 const parsed=parseTvPresenceAvatar(request);if(!parsed)return null;
 if(context.environment!=="staging"||env.APP_ENV!=="staging"||principal.externalProvider==="support"||!principal.staffMemberId||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support)return denied();
 const scope=Object.freeze(parsed.scope),staffId=principal.staffMemberId,staff=new WorkforceStaffMemberAccessProofProvider(env.DB);
 const policies=new PinoriaTvProjectionPolicyService(env.DB),visibility=new PinoriaTvLogicalVisibilityService(env.DB);
 const authorize=async()=>{
  const current=await access.validatePrincipal(principal);
  if(current.userId!==principal.userId||current.staffMemberId!==staffId||current.externalProvider==="support")return denied();
  const proof=await staff.getProof(staffId);if(!proof?.active||proof.staffMemberId!==staffId)return denied();
  await access.authorizeSurface(current,"TOS",{centerId:scope.centerId},proof);
  await access.authorize(current,"pinoria.tv.published.view",{centerId:scope.centerId});
  await readHouseAmbientInstance(policies,visibility,parsed.policyRef,scope.centerId);
 };
 return readPresenceFrame(env,parsed,authorize);
}

/** A display must prove its own session on every read. A Staff session is never substituted. */
export async function readDisplayAvatar(env:Env,query:unknown,media:boolean,resolveCenter:()=>Promise<string>){
 if(env.APP_ENV!=="staging"||typeof media!=="boolean")return denied();
 const parsed=parseTvPresenceAvatar({method:"GET",path:media?TV_AVATAR_MEDIA_V2:TV_AVATAR_FRAME_V2,body:query});
 if(!parsed||parsed.version!==2)return invalid();
 const policies=new PinoriaTvProjectionPolicyService(env.DB);
 const visibility=new PinoriaTvLogicalVisibilityService(env.DB);
 const authorize=async()=>{
  if(await resolveCenter()!==parsed.scope.centerId)return denied();
  await readHouseAmbientInstance(policies,visibility,parsed.policyRef,parsed.scope.centerId);
 };
 return (await readPresenceFrame(env,parsed,authorize)).body;
}

async function readPresenceFrame(env:Env,parsed:Parsed,authorize:()=>Promise<void>){
 const scope=Object.freeze(parsed.scope);
 const presence=new PinoriaPresenceService(env.DB),set=new PinoriaSelfSetService(env.DB);
 const boundAuthorize=async()=>{await authorize();if(!hasTvPresenceAvatarSource(await presence.snapshot(scope.centerId),scope))return unavailable();};
 const readSelf=async()=>{await boundAuthorize();const s=await set.read(scope.selfId,scope.centerId);if(s.selfId!==scope.selfId||s.base.selfId!==scope.selfId)return unavailable();return s;};
 if(parsed.version===2){
  const items=new PinoriaItemService(env.DB);
  const readItem=async(id:string)=>{try{return await items.get(parseCanonicalId<"pinoria_item">(id));}catch(e){if(e instanceof DomainError&&e.httpStatus===404)return null;throw e;}};
  const capture=async(state:Awaited<ReturnType<typeof readSelf>>)=>captureTvAvatarV2(state,scope.centerId,readItem);
  const read=async()=>capture(await readSelf());
  const current=await readStableTvAvatarV2(read);if(!current)return unavailable();await boundAuthorize();
  if(!parsed.media)return{status:200,body:{data:{contractVersion:2,fingerprint:current.fingerprint,closeEyeAvailable:!!current.closeEye,...(current.headwear?{headwearAvailable:true}:{}),layers:current.frame.layers.map(l=>({slot:l.target.slot,positionX:l.positionX,positionY:l.positionY,scale:l.scale,rotationDegrees:l.rotationDegrees}))}}};
  if(parsed.media.fingerprint!==current.fingerprint)return unavailable();
  const target=current.frame.layers.find(l=>l.target.slot===parsed.media?.slot)?.target;if(!target)return unavailable();
  const variant=parsed.media.variant;
  if(!variant)return invalid();
  const checkedState=async()=>{const state=await readSelf();const now=await capture(state);if(now?.fingerprint!==current.fingerprint)return unavailable();return state;};
  const image=variant==="HEAD_FRONT"||variant==="HEAD_BACK"?await readBoundAlternate(current,read,boundAuthorize,env.MEDIA,variant==="HEAD_FRONT"?"front":"back"):variant==="CLOSE_EYE"?await readAuthorizedTvCloseEye(current,read,boundAuthorize,env.MEDIA):await readAuthorizedWorldFrameMedia({revision:current.frame.revision,fingerprint:current.frame.fingerprint,target},scope.centerId,checkedState,boundAuthorize,env.MEDIA);
  return{status:200,body:{data:{contractVersion:2,fingerprint:current.fingerprint,slot:target.slot,variant,image}}};
 }
 const frame=await readTvPresenceAvatarFrame(scope,{authorize,snapshot:center=>presence.snapshot(center),readSelf:()=>set.read(scope.selfId,scope.centerId)});
 if(!frame)return unavailable();
 if(!parsed.media){
  // Only visual transforms and opaque revision fingerprint cross the viewer boundary.
  return{status:200,body:{data:{fingerprint:frame.fingerprint,layers:frame.layers.map(l=>({slot:l.target.slot,positionX:l.positionX,positionY:l.positionY,scale:l.scale,rotationDegrees:l.rotationDegrees}))}}};
 }
 if(parsed.media.fingerprint!==frame.fingerprint)return unavailable();
 const target=frame.layers.find(l=>l.target.slot===parsed.media?.slot)?.target;if(!target)return unavailable();
 const image=await readAuthorizedWorldFrameMedia({revision:frame.revision,fingerprint:frame.fingerprint,target},scope.centerId,readSelf,boundAuthorize,env.MEDIA);
 return{status:200,body:{data:{fingerprint:frame.fingerprint,slot:target.slot,image}}};
}
