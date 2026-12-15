/** PAP-2768/PAP-650 — published TV read-only transport.
 * No operator permission, raw asset key, arbitrary Self or worker control. */
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { StudentHouseGiftTvReadService, type GiftTvScope, type GiftTvReadScope } from "../../modules/pinoria/application/pinoria-student-house-gift-tv-read";
import { PinoriaTvProjectionPolicyService } from "../../modules/pinoria/application/pinoria-tv-projection-policy-service";
import { PinoriaTvLogicalVisibilityService } from "../../modules/pinoria/application/pinoria-tv-logical-visibility-service";
import { readHouseAmbientInstance } from "../../modules/pinoria/application/pinoria-tv-published-policy-read";
import { parseHouseAmbientInstanceRef } from "../../modules/pinoria/domain/house-ambient-instance-ref";
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { TosLearningRequest } from "./tos-transport";
export const GIFT_TV_WEARING_PATH="pinoria/tv-policies/house-ambient/gift-wearing";
export const GIFT_TV_MEDIA_PATH="pinoria/tv-policies/house-ambient/gift-wearing/media";
type MediaInput={wearingVersion:number;itemId:CanonicalId<"pinoria_item">;itemRevision:number};
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Gift TV viewer denied",category:"forbidden",httpStatus:403});};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact TV Visit and media revision required",category:"validation",httpStatus:400});};
const notFound=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:"Current Gift TV Wearing unavailable",category:"not_found",httpStatus:404});};
export function parseStudentHouseGiftTv(request:TosLearningRequest):{kind:"WEARING";scope:GiftTvReadScope}|{kind:"MEDIA";scope:GiftTvScope;media:MediaInput}|null{
 const path=request.path.replace(/^\/+|\/+$/g,"");
 if(path!==GIFT_TV_WEARING_PATH&&path!==GIFT_TV_MEDIA_PATH)return null;
 if(request.method.toUpperCase()!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Gift TV is read only",category:"validation",httpStatus:405});
 if(request.idempotencyKey!==undefined||!request.body||typeof request.body!=="object"||Array.isArray(request.body))return invalid();
 const q=request.body as Record<string,unknown>,base=["centerId","visitId","policyRef"],hasVersion=Object.hasOwn(q,"visitVersion");
 const keys=path===GIFT_TV_MEDIA_PATH?[...base,"visitVersion","wearingVersion","itemId","itemRevision"]:hasVersion?[...base,"visitVersion"]:base;
 if(Object.keys(q).length!==keys.length||Object.keys(q).some(k=>!keys.includes(k))||typeof q.centerId!=="string"||typeof q.visitId!=="string"||
 !isCanonicalId(q.centerId)||!isCanonicalId(q.visitId)||typeof q.policyRef!=="string")return invalid();
 if((path===GIFT_TV_MEDIA_PATH||hasVersion)&&(typeof q.visitVersion!=="number"||!Number.isSafeInteger(q.visitVersion)||q.visitVersion<1))return invalid();
 if(parseHouseAmbientInstanceRef(q.policyRef)?.centerId!==q.centerId)return denied();
 const baseScope={centerId:parseCanonicalId<"center">(q.centerId),visitId:parseCanonicalId<"student_visit">(q.visitId),policyRef:q.policyRef};
 if(path===GIFT_TV_WEARING_PATH)return{kind:"WEARING",scope:{...baseScope,...(typeof q.visitVersion==="number"?{visitVersion:q.visitVersion}:{})}};
 if(typeof q.visitVersion!=="number")return invalid();
 const scope:GiftTvScope={...baseScope,visitVersion:q.visitVersion};
 if(typeof q.wearingVersion!=="number"||!Number.isSafeInteger(q.wearingVersion)||q.wearingVersion<1||typeof q.itemRevision!=="number"||!Number.isSafeInteger(q.itemRevision)||q.itemRevision<1||typeof q.itemId!=="string"||!isCanonicalId(q.itemId))return invalid();
 return{kind:"MEDIA",scope,media:{wearingVersion:q.wearingVersion,itemId:parseCanonicalId<"pinoria_item">(q.itemId),itemRevision:q.itemRevision}};
}
export async function dispatchStudentHouseGiftTv(env:Env,context:RequestContext,access:Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize">,principal:AccessPrincipal,request:TosLearningRequest):Promise<{status:number;body:unknown}|null>{
 const parsed=parseStudentHouseGiftTv(request);if(!parsed)return null;
 if(context.environment!==env.APP_ENV||(env.APP_ENV!=="staging"&&env.APP_ENV!=="development")||principal.externalProvider==="support"||!principal.staffMemberId||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support)return denied();
 const staffId=principal.staffMemberId,staff=new WorkforceStaffMemberAccessProofProvider(env.DB),policies=new PinoriaTvProjectionPolicyService(env.DB),visibility=new PinoriaTvLogicalVisibilityService(env.DB);
 const authorize=async(scope:GiftTvReadScope)=>{
  if(scope.centerId!==parsed.scope.centerId||scope.visitId!==parsed.scope.visitId||scope.visitVersion!==parsed.scope.visitVersion||scope.policyRef!==parsed.scope.policyRef)return denied();
  const current=await access.validatePrincipal(principal);
  if(current.userId!==principal.userId||current.staffMemberId!==staffId||current.externalProvider==="support")return denied();
  const proof=await staff.getProof(staffId);if(!proof?.active||proof.staffMemberId!==staffId)return denied();
  await access.authorizeSurface(current,"TOS",{centerId:scope.centerId},proof);
  await access.authorize(current,"pinoria.tv.published.view",{centerId:scope.centerId});
  await access.authorize(current,"pinoria.tv.dressing.view",{centerId:scope.centerId});
  const policy=await readHouseAmbientInstance(policies,visibility,scope.policyRef,scope.centerId),arrival=policy.configuration.events.ARRIVAL;
  if(!arrival.enabled||(policy.configuration.quietMode&&arrival.suppressInQuietMode))return denied();
 };
 const service=new StudentHouseGiftTvReadService(env.DB,env.MEDIA);
 const data=parsed.kind==="WEARING"?await service.read(parsed.scope,authorize):await service.media(parsed.scope,parsed.media,authorize);
 if(!data)return notFound();
 return{status:200,body:{data}};
}
