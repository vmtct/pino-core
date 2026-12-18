/** PAP-1379: Founder-approved Staging Cần Thơ TV avatar presentation.
 * Authenticated Center-scoped published viewer + currently active exact presence.
 * No arbitrary Self, catalog, Gift, raw storage key, write or Production admission.
 */
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { RequestContext } from "../../app/request-context";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { PinoriaPresenceService } from "../../modules/pinoria/application/pinoria-presence-service";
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
const CANTHO_QA_CENTER="01a208c1-8909-7aee-891b-109558e986f9";
type Slot=typeof SELF_EQUIPMENT_SLOTS[number];
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"TV avatar viewer denied",category:"forbidden",httpStatus:403});};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact TV presence and frame required",category:"validation",httpStatus:400});};
const unavailable=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:"Current TV avatar unavailable",category:"not_found",httpStatus:404});};
type Parsed={scope:TvPresenceAvatarScope;policyRef:string;media:null|{fingerprint:string;slot:Slot}};
export function parseTvPresenceAvatar(request:TosLearningRequest):Parsed|null {
 const path=request.path.replace(/^\/+|\/+$/g,"");
 if(path!==TV_AVATAR_FRAME&&path!==TV_AVATAR_MEDIA)return null;
 if(request.method.toUpperCase()!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"TV avatar is read only",category:"validation",httpStatus:405});
 if(request.idempotencyKey!==undefined||!request.body||typeof request.body!=="object"||Array.isArray(request.body))return invalid();
 const q=request.body as Record<string,unknown>,keys=["centerId","policyRef","selfId","actorType","sourceType","sourceId",...(path===TV_AVATAR_MEDIA?["fingerprint","slot"]:[])];
 if(Object.keys(q).length!==keys.length||Object.keys(q).some(k=>!keys.includes(k))||
  typeof q.centerId!=="string"||!isCanonicalId(q.centerId)||typeof q.selfId!=="string"||!isCanonicalId(q.selfId)||
  typeof q.sourceId!=="string"||!isCanonicalId(q.sourceId)||typeof q.policyRef!=="string")return invalid();
 if(q.centerId!==CANTHO_QA_CENTER||parseHouseAmbientInstanceRef(q.policyRef)?.centerId!==q.centerId)return denied();
 if(!((q.actorType==="LEARNER"&&q.sourceType==="STUDENT_VISIT")||(q.actorType==="STAFF"&&q.sourceType==="TIMEKEEPING_SESSION")))return invalid();
 const scope:TvPresenceAvatarScope={centerId:parseCanonicalId<"center">(q.centerId),selfId:parseCanonicalId<"pinoria_self">(q.selfId),sourceId:parseCanonicalId(q.sourceId),actorType:q.actorType,sourceType:q.sourceType};
 if(path===TV_AVATAR_FRAME)return{scope,policyRef:q.policyRef,media:null};
 if(typeof q.fingerprint!=="string"||!/^[0-9a-f]{64}$/.test(q.fingerprint)||typeof q.slot!=="string"||!(SELF_EQUIPMENT_SLOTS as readonly string[]).includes(q.slot))return invalid();
 return{scope,policyRef:q.policyRef,media:{fingerprint:q.fingerprint,slot:q.slot as Slot}};
}
export async function dispatchTvPresenceAvatar(env:Env,context:RequestContext,access:Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize">,principal:AccessPrincipal,request:TosLearningRequest):Promise<{status:number;body:unknown}|null>{
 const parsed=parseTvPresenceAvatar(request);if(!parsed)return null;
 if(context.environment!=="staging"||env.APP_ENV!=="staging"||principal.externalProvider==="support"||!principal.staffMemberId||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support)return denied();
 const scope=Object.freeze(parsed.scope),staffId=principal.staffMemberId,staff=new WorkforceStaffMemberAccessProofProvider(env.DB);
 const policies=new PinoriaTvProjectionPolicyService(env.DB),visibility=new PinoriaTvLogicalVisibilityService(env.DB),presence=new PinoriaPresenceService(env.DB),set=new PinoriaSelfSetService(env.DB);
 const authorize=async()=>{
  const current=await access.validatePrincipal(principal);
  if(current.userId!==principal.userId||current.staffMemberId!==staffId||current.externalProvider==="support")return denied();
  const proof=await staff.getProof(staffId);if(!proof?.active||proof.staffMemberId!==staffId)return denied();
  await access.authorizeSurface(current,"TOS",{centerId:scope.centerId},proof);
  await access.authorize(current,"pinoria.tv.published.view",{centerId:scope.centerId});
  await readHouseAmbientInstance(policies,visibility,parsed.policyRef,scope.centerId);
 };
 const boundAuthorize=async()=>{await authorize();if(!hasTvPresenceAvatarSource(await presence.snapshot(scope.centerId,env.APP_ENV),scope))return unavailable();};
 const readSelf=async()=>{await boundAuthorize();const s=await set.read(scope.selfId,scope.centerId);if(s.selfId!==scope.selfId||s.base.selfId!==scope.selfId)return unavailable();return s;};
 const frame=await readTvPresenceAvatarFrame(scope,{authorize,snapshot:center=>presence.snapshot(center,env.APP_ENV),readSelf:()=>set.read(scope.selfId,scope.centerId)});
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
