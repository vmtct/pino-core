// PAP-2092 / PAP-2032 / PNR-WISH. Strict BO PLS event namespace; never intercept legacy Wish.
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PlsWishPublishedItemRead} from "../../modules/wish/application/pls-wish-published-item-read";
import {PlsWishBoEventAdmission} from "../../modules/wish/application/pls-wish-bo-event-admission";
import {PlsWishEventReadRepository} from "../../modules/wish/application/pls-wish-event-read-repository";
import {PlsWishAtomicReversalRepository} from "../../modules/wish/application/pls-wish-atomic-reversal-repository";
import {PlsWishReversalSnapshotLoader} from "../../modules/wish/application/pls-wish-reversal-snapshot-loader";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import type {BoAccessRequest} from "./bo-transport";
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid BO Wish Event request",category:"validation",httpStatus:400});};
const absent=():never=>{throw new DomainError({code:ErrorCode.NotFound,message:"Wish Event route not found",category:"not_found",httpStatus:404});};
function id<K extends string>(v:unknown){if(typeof v!=="string")return invalid();try{return parseCanonicalId<K>(v);}catch{return invalid();}}
function obj(v:unknown,allowed:string[]){if(!v||typeof v!=="object"||Array.isArray(v))return invalid();const r=v as Record<string,unknown>;if(Object.keys(r).some(k=>!allowed.includes(k)))return invalid();return r;}
const prefix="pinoria/pls-wish/events";
export async function dispatchBoPlsWishEvent(env:Pick<Env,"DB"|"MEDIA">,c:RequestContext,access:AccessService,p:AccessPrincipal,r:BoAccessRequest):Promise<{status:number;body:{data:unknown}}|null>{
 const path=r.path.replace(/^\/+|\/+$/g,"");if(path!==prefix&&!path.startsWith(prefix+"/"))return null;
 const rest=path.slice(prefix.length);if(rest.includes("//"))return absent();
 const parts=rest?rest.slice(1).split("/"):[];
 const reward=parts.length===3&&parts[1]==="reward-media"&&/^(?:[1-9]|10)$/.test(parts[2]!);
 if(!reward&&(parts.length>2||(parts.length===2&&parts[1]!=="invalidate")))return absent();
 const method=r.method.toUpperCase(),mutate=parts.length===2;
 if(method!==(mutate?"POST":"GET"))throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"Unsupported Wish Event method",category:"validation",httpStatus:405});
 const resource=obj(r.resource,["centerId"]),centerId=id<"center">(resource.centerId);
 const admission=new PlsWishBoEventAdmission(env.DB,access,new PlsWishEventReadRepository(env.DB),new PlsWishAtomicReversalRepository(env.DB),new PlsWishReversalSnapshotLoader(env.DB));
 if(!parts.length){
  const b=obj(r.body??{},["limit","learnerId","before"]),limit=b.limit??50;if(typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>100)return invalid();
  let before;if(b.before!==undefined){const v=obj(b.before,["eventId","createdAt"]);if(typeof v.createdAt!=="string")return invalid();before={eventId:id<"pinoria_wish_debit">(v.eventId),createdAt:v.createdAt};}
  const data=await admission.list(c,p,centerId,{limit,...(b.learnerId===undefined?{}:{learnerId:id<"student_profile">(b.learnerId)}),...(before?{before}:{})});return {status:200,body:{data}};
 }
 const eventId=id<"pinoria_wish_debit">(parts[0]);
 if(reward){
  obj(r.body??{},[]);if(r.idempotencyKey!==undefined)return invalid();
  const detail=await admission.detail(c,p,centerId,eventId),ordinal=Number(parts[2]);
  const outcome=detail.outcomes.find(o=>o.ordinal===ordinal);if(!outcome)return absent();
  const media=await new PlsWishPublishedItemRead(env.DB,env.MEDIA).preview(outcome.item_id,outcome.item_revision);
  if(media.rarity!==outcome.rarity)return absent();
  const fresh=await admission.detail(c,p,centerId,eventId),again=fresh.outcomes.find(o=>o.ordinal===ordinal);
  if(!again||again.item_id!==outcome.item_id||again.item_revision!==outcome.item_revision||again.rarity!==outcome.rarity)return absent();
  return {status:200,body:{data:media}};
 }
 if(!mutate){obj(r.body??{},[]);return {status:200,body:{data:await admission.detail(c,p,centerId,eventId)}};}
 const b=obj(r.body,["reason"]),key=r.idempotencyKey;
 if(typeof b.reason!=="string"||!b.reason.trim()||b.reason.trim().length>1000||typeof key!=="string"||!key.trim()||key.length>256)return invalid();
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key.trim()));
 const requestKeyHash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
 return {status:200,body:{data:await admission.invalidate(c,p,{centerId,eventId,requestKeyHash,reason:b.reason.trim()})}};
}
