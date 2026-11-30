// PAP-2029: native Person transport candidate; not mounted, no new grant.
import type {RequestContext} from "../../app/request-context";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import type {NativeWishEligibilityCandidate} from "../../modules/wish/application/person-wish-native-eligibility-candidate";
import type {NativeWishQuoteCandidate} from "../../modules/wish/application/person-wish-native-quote-candidate";
import type {NativeWishDrawAdmissionCandidate} from "../../modules/wish/application/person-wish-native-draw-admission-candidate";
import type {NativeWishRevealCandidate} from "../../modules/wish/application/person-wish-native-reveal-candidate";
import type {NativeWishScopeKey} from "../../modules/wish/application/person-wish-native-scope-candidate";
import type {TosLearningRequest} from "./tos-transport";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
type Dependencies={eligibility:Pick<NativeWishEligibilityCandidate,"lookup">;quote:Pick<NativeWishQuoteCandidate,"quote">;draw:Pick<NativeWishDrawAdmissionCandidate,"draw">;reveal:Pick<NativeWishRevealCandidate,"reveal">};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Person Wish request",category:"validation",httpStatus:400});};
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Wish requires an authorized Staff session",category:"forbidden",httpStatus:403});};
const absent=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:"Wish record unavailable",category:"not_found",httpStatus:404});};
function id<K extends string>(v:unknown){if(typeof v!=="string")return invalid();try{return parseCanonicalId<K>(v);}catch{return invalid();}}
function positive(v:unknown,max:number){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<1||v>max)return invalid();return v;}
function exact(body:unknown,keys:readonly string[]){
 if(!body||typeof body!=="object"||Array.isArray(body))return invalid();
 const b=body as Record<string,unknown>;
 if(Object.keys(b).length!==keys.length||keys.some(k=>!Object.hasOwn(b,k)))return invalid();
 return b;
}
const personKeys=["personId","centerId"] as const,sourceKeys=[...personKeys,"sourceType","sourceId"] as const;
function scope(b:Record<string,unknown>):NativeWishScopeKey{
 if(b.sourceType!=="STUDENT_VISIT"&&b.sourceType!=="TIMEKEEPING_SESSION")return invalid();
 return {personId:id<"person">(b.personId),centerId:id<"center">(b.centerId),sourceType:b.sourceType,sourceId:id<"wish_presence_source">(b.sourceId)};
}
export async function dispatchNativePersonWishCandidate(deps:Dependencies,context:RequestContext,principal:AccessPrincipal,proof:StaffMemberAccessProof|null,request:TosLearningRequest):Promise<{status:number;body:{data:unknown}}|null>{
 const path=request.path.replace(/^\/+|\/+$/g,""),prefix="pinoria/person-pls-wish/";
 const op=path.startsWith(prefix)?path.slice(prefix.length):"";
 if(!["eligibility","quote","draw","reveal"].includes(op))return null;
 if((context.environment!=="staging"&&context.environment!=="development")||context.actor?.actorType!=="user"||context.actor.actorId!==principal.userId||context.actor.support||principal.externalProvider==="support"||!principal.staffMemberId||!proof?.active||proof.staffMemberId!==principal.staffMemberId)return denied();
 if(request.method.toUpperCase()!==(op==="draw"?"POST":"GET"))throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported Person Wish method",category:"validation",httpStatus:405});
 if(op==="eligibility"){
  const b=exact(request.body,personKeys),data=await deps.eligibility.lookup(context,principal,proof,{personId:id<"person">(b.personId),centerId:id<"center">(b.centerId)});
  if(!data)return absent();
  return {status:200,body:{data}};
 }
 if(op==="quote")return {status:200,body:{data:await deps.quote.quote(context,principal,proof,scope(exact(request.body,sourceKeys)))}};
 if(op==="reveal"){
  const b=exact(request.body,[...sourceKeys,"eventId"]),data=await deps.reveal.reveal(context,principal,proof,{...scope(b),eventId:id<"person_pls_event">(b.eventId)});
  if(!data)return absent();
  return {status:200,body:{data}};
 }
 const b=exact(request.body,[...sourceKeys,"policyRevisionId","bannerRevisionId","expectedCost","count"]);
 const raw=request.idempotencyKey;
 if(typeof raw!=="string"||raw!==raw.trim()||!raw||raw.length>256)return invalid();
 const key={...scope(b),policyRevisionId:id<"pinoria_wish_policy_revision">(b.policyRevisionId),bannerRevisionId:id<"pinoria_wish_banner_revision">(b.bannerRevisionId),expectedCost:positive(b.expectedCost,1000000),count:positive(b.count,10)};
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw)),requestKeyHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
 return {status:201,body:{data:await deps.draw.draw(context,principal,proof,{...key,requestKeyHash})}};
}
