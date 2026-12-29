/** PAP-2733 / PAP-3153: TOS draft transport for development and Staging only.
 * An admitted service-to-service caller must derive principal and surface
 * from verified server-side context. These values must never be read from JSON.
 */
import type {QuoteLeaderAdmission} from "../../modules/workforce/application/quote-leader-admission";
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {QuoteDraftService} from "../../modules/acquisition/application/quote-draft-service";
import type {DayOfLearningRequest,DayOfLearningResult} from "./day-of-learning-transport";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";

export const QUOTE_DRAFT_CANDIDATE_PREFIX="acquisition/quote-drafts";
type Service=Pick<QuoteDraftService,"list"|"read"|"create"|"recover"|"update">;
type TrustedScope=Readonly<{surface:string;leader:Pick<QuoteLeaderAdmission,"resolveCenter">;mode:"development"|"staging"}>;
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Quote operator scope denied",category:"forbidden",httpStatus:403});};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid quote draft request",category:"validation",httpStatus:400});};
function exact(value:unknown,required:readonly string[],optional:readonly string[]=[]):Record<string,unknown>{
 if(!value||typeof value!=="object"||Array.isArray(value))return invalid();
 const body=value as Record<string,unknown>;
 if(required.some(k=>!Object.hasOwn(body,k))||Object.keys(body).some(k=>!required.includes(k)&&!optional.includes(k)))return invalid();
 return body;
}
function limit(value:unknown):number{
 const n=value===undefined?50:typeof value==="string"&&/^[1-9]\d{0,2}$/.test(value)?Number(value):value;
 if(typeof n!=="number"||!Number.isSafeInteger(n)||n<1||n>100)return invalid();
 return n;
}
export async function dispatchQuoteDraftCandidate(service:Service,context:RequestContext,principal:AccessPrincipal,scope:TrustedScope,request:DayOfLearningRequest):Promise<DayOfLearningResult|null>{
 const path=request.path.replace(/^\/+|\/+$/g,"");
 if(path!==QUOTE_DRAFT_CANDIDATE_PREFIX&&!path.startsWith(QUOTE_DRAFT_CANDIDATE_PREFIX+"/"))return null;
 const actor=context.actor;
 if((scope.mode!=="development"&&scope.mode!=="staging")||context.environment!==scope.mode||
   scope.surface!=="TOS"||actor?.actorType!=="user"||actor.support||principal.externalProvider==="support"||
   !principal.externalSubject||actor.subject!==principal.externalSubject||actor.actorId!==principal.userId||
   !principal.staffMemberId)return denied();
 const centerId=await scope.leader.resolveCenter(principal);
 if(!isCanonicalId(centerId))return denied();
 const method=request.method.toUpperCase(),suffix=path===QUOTE_DRAFT_CANDIDATE_PREFIX?"":path.slice(QUOTE_DRAFT_CANDIDATE_PREFIX.length+1);
 const body=request.body===undefined&&(method==="GET")?{}:request.body;
 // Intent ID is the sole create/recovery key; reject competing idempotency headers.
 if(request.idempotencyKey!==undefined)return invalid();
 if(method==="GET"&&suffix===""){
  const query=exact(body,[],["limit"]);
  return {status:200,body:{data:await service.list(principal,centerId,limit(query.limit))}};
 }
 if(method==="POST"&&suffix===""){
  const result=await service.create(principal,centerId,exact(body,["intentId","recipient","draft"]));
  return {status:result.outcome==="created"?201:200,body:{data:result}};
 }
 if(method==="POST"&&suffix==="recover"){
  return {status:200,body:{data:await service.recover(principal,centerId,exact(body,["intentId","recipient","draft"]))}};
 }
 if(!isCanonicalId(suffix))return invalid();
 if(method==="GET"){
  exact(body,[]);
  return {status:200,body:{data:await service.read(principal,centerId,suffix)}};
 }
 if(method==="PATCH"){
  return {status:200,body:{data:await service.update(principal,centerId,suffix,exact(body,["expectedRevision","recipient","draft"]))}};
 }
 return invalid();
}
