import type { FounderActorContext } from "../../app/request-context";
import { createFounderRequestContext } from "../../app/request-context";
import { FounderWishBannerService, type WishBannerPoolDraftItem } from "../../modules/wish/application/founder-wish-banner-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export interface FounderRequest { method:string;path:string;body?:unknown;idempotencyKey?:string }
export interface FounderResponse { status:number;body:unknown;requestId:string }

export async function executeFounderRequest(env:Env,request:FounderRequest,actor:FounderActorContext):Promise<FounderResponse>{
  const context=createFounderRequestContext(env.APP_ENV,validateActor(actor));
  try{
    const method=request.method.toUpperCase(),path=request.path.replace(/^\/+|\/+$/g,""),body=request.body===undefined?{}:objectBody(request.body);
    const wish=new FounderWishBannerService(env.DB);
    if(method==="GET"&&path==="pinoria/wish/catalog")return ok(await wish.catalog(),context.requestId);
    if(method==="GET"&&path==="pinoria/wish/banners")return ok(await wish.list(),context.requestId);
    if(method==="POST"&&path==="pinoria/wish/banners")return created(await wish.createDraft(context,createDraftInput(body)),context.requestId);
    const validation=/^pinoria\/wish\/banners\/([0-9a-f-]{36})\/validation$/.exec(path);
    if(method==="GET"&&validation)return ok(await wish.validateDraft(bannerId(validation[1]!)),context.requestId);
    const lifecycle=/^pinoria\/wish\/banners\/([0-9a-f-]{36})\/(schedule|activate|retire)$/.exec(path);
    if(method==="POST"&&lifecycle){
      const id=bannerId(lifecycle[1]!),version=requiredInteger(body.expectedVersion);
      const data=lifecycle[2]==="schedule"?await wish.schedule(context,id,version)
        :lifecycle[2]==="activate"?await wish.activate(context,id,version)
        :await wish.retire(context,id,version);
      return ok(data,context.requestId);
    }
    const detail=/^pinoria\/wish\/banners\/([0-9a-f-]{36})$/.exec(path);
    if(method==="PATCH"&&detail)return ok(await wish.updateDraft(context,bannerId(detail[1]!),requiredInteger(body.expectedVersion),updateDraftInput(body)),context.requestId);
    if(method==="GET"&&detail)return ok(await wish.get(bannerId(detail[1]!)),context.requestId);
    dispatchUnavailable();
  }catch(error){
    const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"An unexpected error occurred",category:"internal",httpStatus:500,cause:error});
    return{status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,details:failure.details,requestId:context.requestId}},requestId:context.requestId};
  }
}

function createDraftInput(body:Record<string,unknown>){
  const pools=objectBody(body.pools);
  return {
    bannerKey:requiredString(body.bannerKey),familyKey:requiredString(body.familyKey),
    bearerId:parseCanonicalId<"pinoria_wish_bearer">(requiredString(body.bearerId)),
    signatureSetId:parseCanonicalId<"pinoria_wearable_set">(requiredString(body.signatureSetId)),rulesVersion:requiredString(body.rulesVersion),
    startsAt:requiredString(body.startsAt),endsAt:requiredString(body.endsAt),displayName:requiredString(body.displayName),
    storyHook:requiredString(body.storyHook),heroAssetKey:requiredString(body.heroAssetKey),regionKey:requiredString(body.regionKey),
    pools:{
      offBannerMythic:poolItems(pools.offBannerMythic),
      rare:poolItems(pools.rare),
      common:poolItems(pools.common),
    },
  };
}
function updateDraftInput(body:Record<string,unknown>){
  const pools=objectBody(body.pools);
  return {familyKey:requiredString(body.familyKey),bearerId:parseCanonicalId<"pinoria_wish_bearer">(requiredString(body.bearerId)),signatureSetId:parseCanonicalId<"pinoria_wearable_set">(requiredString(body.signatureSetId)),rulesVersion:requiredString(body.rulesVersion),startsAt:requiredString(body.startsAt),endsAt:requiredString(body.endsAt),displayName:requiredString(body.displayName),storyHook:requiredString(body.storyHook),heroAssetKey:requiredString(body.heroAssetKey),regionKey:requiredString(body.regionKey),pools:{offBannerMythic:poolItems(pools.offBannerMythic),rare:poolItems(pools.rare),common:poolItems(pools.common)}};
}
function poolItems(value:unknown):WishBannerPoolDraftItem[]{
  if(!Array.isArray(value)||value.length===0)invalid("Wish pool must be a non-empty array");
  return value.map((entry)=>{
    const item=objectBody(entry),weight=item.weight===undefined?undefined:positiveNumber(item.weight);
    return {wearableId:parseCanonicalId<"pinoria_wearable_item">(requiredString(item.wearableId)),...(weight===undefined?{}:{weight})};
  });
}
function objectBody(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function requiredString(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function requiredInteger(value:unknown):number{if(!Number.isSafeInteger(value)||Number(value)<1)invalid("Required integer is invalid");return Number(value);}
function positiveNumber(value:unknown):number{if(typeof value!=="number"||!Number.isFinite(value)||value<=0)invalid("Pool weight must be positive");return value;}
function bannerId(value:string){return parseCanonicalId<"pinoria_wish_banner">(value);}
function ok(data:unknown,requestId:string):FounderResponse{return{status:200,body:{data},requestId};}
function created(data:unknown,requestId:string):FounderResponse{return{status:201,body:{data},requestId};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function dispatchUnavailable():never{
  throw new DomainError({
    code:ErrorCode.LearnerDeliveryUnavailable,
    message:"Learner and delivery operations are unavailable during the greenfield rebase",
    category:"infrastructure",
    httpStatus:503,
  });
}
function validateActor(actor:FounderActorContext):FounderActorContext{
  if(actor?.actorType!=="founder"||typeof actor.subject!=="string"||!actor.subject.trim()){
    throw new DomainError({code:ErrorCode.Unauthorized,message:"Founder actor is required",category:"unauthorized",httpStatus:401});
  }
  return actor;
}
