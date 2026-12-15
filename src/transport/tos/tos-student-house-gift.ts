/** PAP-2768/PAP-650 — Station-only transport. No TV mutation,
 * no caller-provided Self, actor, media proof or worker control. */
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { WorkforceStaffMemberAccessProofProvider } from "../../modules/workforce/application/staff-member-access-proof-provider";
import { createStudentHouseGiftRuntime } from "../../modules/pinoria/application/pinoria-student-house-gift-runtime";
import { STUDENT_HOUSE_GIFT_PERMISSION, type GiftScope, type GiftAction } from "../../modules/pinoria/application/pinoria-student-house-gift-store";
import { parseHouseAmbientInstanceRef } from "../../modules/pinoria/domain/house-ambient-instance-ref";
import { isCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { TosLearningRequest } from "./tos-transport";
export const STUDENT_HOUSE_GIFT_STATION_PATH="pinoria/student-house/gift";
type Scope=Omit<GiftScope,"selfId">;
type Command=Scope&GiftAction&{offerToken:string;idempotencyKey:string};
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Gift Station denied",category:"forbidden",httpStatus:403});};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Exact Gift Station Visit and intent required",category:"validation",httpStatus:400});};
export function parseStudentHouseGiftStation(request:TosLearningRequest):{method:"GET";scope:Scope}|{method:"POST";command:Command}|null{
 if(request.path.replace(/^\/+|\/+$/g,"")!==STUDENT_HOUSE_GIFT_STATION_PATH)return null;
 const method=request.method.toUpperCase();
 if(method!=="GET"&&method!=="POST")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Gift Station method unavailable",category:"validation",httpStatus:405});
 if(!request.body||typeof request.body!=="object"||Array.isArray(request.body))return invalid();
 const b=request.body as Record<string,unknown>;
 const keys=method==="GET"?["centerId","visitId","visitVersion","policyRef"]:["centerId","visitId","visitVersion","policyRef","action","itemId","offerToken"];
 if(Object.keys(b).length!==keys.length||Object.keys(b).some(k=>!keys.includes(k))||typeof b.centerId!=="string"||typeof b.visitId!=="string"||!isCanonicalId(b.centerId)||!isCanonicalId(b.visitId)||typeof b.visitVersion!=="number"||!Number.isSafeInteger(b.visitVersion)||b.visitVersion<1||typeof b.policyRef!=="string")return invalid();
 const instance=parseHouseAmbientInstanceRef(b.policyRef);
 if(!instance||instance.centerId!==b.centerId)return denied();
 const scope:Scope={centerId:parseCanonicalId<"center">(b.centerId),visitId:parseCanonicalId<"student_visit">(b.visitId),visitVersion:b.visitVersion,policyRef:b.policyRef};
 if(method==="GET"){if(request.idempotencyKey!==undefined)return invalid();return {method,scope};}
 if(typeof request.idempotencyKey!=="string"||request.idempotencyKey.length<8||request.idempotencyKey.length>160||request.idempotencyKey.trim()!==request.idempotencyKey||typeof b.offerToken!=="string"||!/^[0-9a-f]{64}$/.test(b.offerToken))return invalid();
 let action:GiftAction;
 if(b.action==="SELECT"&&typeof b.itemId==="string"&&isCanonicalId(b.itemId))action={action:"SELECT",itemId:parseCanonicalId<"pinoria_item">(b.itemId)};
 else if(b.action==="SKIP"&&b.itemId===null)action={action:"SKIP"};
 else return invalid();
 return {method,command:{...scope,...action,offerToken:b.offerToken,idempotencyKey:request.idempotencyKey}};
}
export async function dispatchStudentHouseGiftStation(env:Env,context:RequestContext,access:Pick<AccessService,"validatePrincipal"|"authorizeSurface"|"authorize">,principal:AccessPrincipal,request:TosLearningRequest,onAccepted?:(visitId:Scope["visitId"])=>void):Promise<{status:number;body:unknown}|null>{
 const parsed=parseStudentHouseGiftStation(request);if(!parsed)return null;
 if(context.environment!==env.APP_ENV||(env.APP_ENV!=="staging"&&env.APP_ENV!=="development")||principal.externalProvider==="support"||!principal.staffMemberId||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support)return denied();
 const staffId=principal.staffMemberId;
 const staff=new WorkforceStaffMemberAccessProofProvider(env.DB);
 const authorize=async(scope:Scope)=>{
  const current=await access.validatePrincipal(principal);
  if(current.userId!==principal.userId||current.staffMemberId!==staffId||current.externalProvider==="support")return denied();
  const proof=await staff.getProof(staffId);
  if(!proof?.active||proof.staffMemberId!==staffId)return denied();
  await access.authorizeSurface(current,"TOS",{centerId:scope.centerId},proof);
  await access.authorize(current,"pinoria.tv.published.view",{centerId:scope.centerId});
  await access.authorize(current,"pinoria.tv.dressing.view",{centerId:scope.centerId});
  await access.authorize(current,STUDENT_HOUSE_GIFT_PERMISSION,{centerId:scope.centerId});
 };
 const runtime=createStudentHouseGiftRuntime(env),actor={context,actorId:principal.userId,staffId,authorize};
 if(parsed.method==="GET")return {status:200,body:{data:await runtime.read(parsed.scope,actor)}};
 const accepted=await runtime.accept(parsed.command,actor);
 // The durable acceptance is already committed. A failure to enqueue fast-path
 // processing cannot change its receipt; the existing cron recovers PENDING.
 if(accepted.state==="PENDING"&&onAccepted){try{onAccepted(accepted.visitId);}catch{/* recovery remains durable */}}
 return {status:202,body:{data:accepted}};
}
