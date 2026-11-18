// PAP-2031 / PNR-WISH — strict TOS draw request contract, not mounted.
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { PlsWishDrawKey } from "../../modules/wish/application/pls-wish-atomic-draw-repository";
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid PLS Wish request",category:"validation",httpStatus:400});};
const keys=["learnerId","centerId","policyRevisionId","bannerRevisionId","expectedCost","count"] as const;
function id<K extends string>(v:unknown){if(typeof v!=="string")return invalid();try{return parseCanonicalId<K>(v);}catch{return invalid();}}
function positive(v:unknown,max:number){if(typeof v!=="number"||!Number.isSafeInteger(v)||v<1||v>max)return invalid();return v;}
export async function decodeTosPlsWishDraw(body:unknown,idempotencyKey:unknown):Promise<PlsWishDrawKey>{
 if(!body||typeof body!=="object"||Array.isArray(body))return invalid();
 const b=body as Record<string,unknown>;
 if(Object.keys(b).length!==keys.length||keys.some(k=>!Object.hasOwn(b,k)))return invalid();
 if(typeof idempotencyKey!=="string"||!idempotencyKey.trim()||idempotencyKey.trim().length>256)return invalid();
 const key={learnerId:id<"student_profile">(b.learnerId),centerId:id<"center">(b.centerId),policyRevisionId:id<"pinoria_wish_policy_revision">(b.policyRevisionId),bannerRevisionId:id<"pinoria_wish_banner_revision">(b.bannerRevisionId),expectedCost:positive(b.expectedCost,1000000),count:positive(b.count,10)};
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(idempotencyKey.trim()));
 return {...key,requestKeyHash:Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("")};
}
