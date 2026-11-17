// PAP-2030 / PNR-WISH — strict successor HO request decoder; no mounted route.
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { PolicyDefinition } from "../../modules/wish/application/pls-wish-policy-configuration-repository";
import type { BannerDraftItem } from "../../modules/wish/application/pls-wish-banner-configuration-repository";
import { parseWishRevealMedia } from "../../modules/wish/domain/pls-wish-reveal-media";
type Versions={expectedDraftVersion:number;expectedPointerVersion:number};
type Publication={draftVersion:number;expectedPointerVersion:number};
type Retirement={revisionId:string;expectedPointerVersion:number;reason:string};
type PolicyDraft=Versions&{centerId:string;name:string;cost:number;definition:PolicyDefinition};
type BannerDraft=Versions&{bannerId:string;centerId:string|null;familyId:string;name:string;startsAt:string;endsAt:string;pool:BannerDraftItem[]};
export type HoWishCommand=
 |{action:"policies"|"banners"}
 |{action:"savePolicy";input:PolicyDraft}
 |{action:"saveBanner";input:BannerDraft}
 |{action:"publishPolicy";input:Publication&{centerId:string}}
 |{action:"publishBanner";input:Publication&{bannerId:string}}
 |{action:"retirePolicy";input:Retirement&{centerId:string}}
 |{action:"retireBanner";input:Retirement&{bannerId:string}};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Wish configuration request",category:"validation",httpStatus:400});};
function object(value:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!value||typeof value!=="object"||Array.isArray(value))return invalid();
 const r=value as Record<string,unknown>;
 if(Object.keys(r).length!==keys.length||keys.some(k=>!Object.hasOwn(r,k)))return invalid();
 return r;
}
function str(v:unknown):string{if(typeof v!=="string"||!v.trim())return invalid();return v;}
function id<K extends string>(v:unknown){try{return parseCanonicalId<K>(str(v));}catch{return invalid();}}
function num(v:unknown):number{if(typeof v!=="number"||!Number.isFinite(v))return invalid();return v;}
function integer(v:unknown,min=0){const n=num(v);if(!Number.isSafeInteger(n)||n<min)return invalid();return n;}
function flag(v:unknown):boolean{if(typeof v!=="boolean")return invalid();return v;}
function list(v:unknown):readonly unknown[]{if(!Array.isArray(v))return invalid();return v;}
function definition(v:unknown):PolicyDefinition{
  const keys=["rates","hard4","hard5","soft5","curve","featuredGuarantee"];
 const withMedia=!!v&&typeof v==="object"&&Object.hasOwn(v,"media");
 const r=object(v,withMedia?[...keys,"media"]:keys),rates=list(r.rates);
 let media; if(withMedia){try{media=parseWishRevealMedia(r.media);}catch{return invalid();}}
 if(rates.length!==3)return invalid();
 return {...(media?{media}:{}),rates:[num(rates[0]),num(rates[1]),num(rates[2])],hard4:integer(r.hard4,1),hard5:integer(r.hard5,1),soft5:integer(r.soft5,1),featuredGuarantee:flag(r.featuredGuarantee),curve:list(r.curve).map(x=>{const s=object(x,["position","rate"]);return {position:integer(s.position,1),rate:num(s.rate)};})};
}
function pool(v:unknown):BannerDraftItem[]{return list(v).map(x=>{const r=object(x,["itemId","revision","weight","featured"]);return {itemId:id<"pinoria_item">(r.itemId),revision:integer(r.revision,1),weight:num(r.weight),featured:flag(r.featured)};});}
export function decodeHoWishCommand(action:unknown,body:unknown):HoWishCommand{
 if(action==="policies"||action==="banners"){object(body??{},[]);return {action};}
 if(action==="savePolicy"){
  const r=object(body,["centerId","expectedDraftVersion","expectedPointerVersion","name","cost","definition"]);
  return {action,input:{centerId:id<"center">(r.centerId),expectedDraftVersion:integer(r.expectedDraftVersion),expectedPointerVersion:integer(r.expectedPointerVersion),name:str(r.name),cost:integer(r.cost,1),definition:definition(r.definition)}};
 }
 if(action==="saveBanner"){
  const r=object(body,["bannerId","centerId","expectedDraftVersion","expectedPointerVersion","familyId","name","startsAt","endsAt","pool"]);
  return {action,input:{bannerId:id<"pinoria_wish_banner">(r.bannerId),centerId:r.centerId===null?null:id<"center">(r.centerId),expectedDraftVersion:integer(r.expectedDraftVersion),expectedPointerVersion:integer(r.expectedPointerVersion),familyId:str(r.familyId),name:str(r.name),startsAt:str(r.startsAt),endsAt:str(r.endsAt),pool:pool(r.pool)}};
 }
 if(action==="publishPolicy"||action==="publishBanner"){
  const key=action==="publishPolicy"?"centerId":"bannerId",r=object(body,[key,"draftVersion","expectedPointerVersion"]),common={draftVersion:integer(r.draftVersion,1),expectedPointerVersion:integer(r.expectedPointerVersion)};
  return action==="publishPolicy"?{action,input:{...common,centerId:id<"center">(r.centerId)}}:{action,input:{...common,bannerId:id<"pinoria_wish_banner">(r.bannerId)}};
 }
 if(action==="retirePolicy"||action==="retireBanner"){
  const key=action==="retirePolicy"?"centerId":"bannerId",r=object(body,[key,"revisionId","expectedPointerVersion","reason"]),common={revisionId:id<"wish_revision">(r.revisionId),expectedPointerVersion:integer(r.expectedPointerVersion,1),reason:str(r.reason)};
  return action==="retirePolicy"?{action,input:{...common,centerId:id<"center">(r.centerId)}}:{action,input:{...common,bannerId:id<"pinoria_wish_banner">(r.bannerId)}};
 }
 return invalid();
}
