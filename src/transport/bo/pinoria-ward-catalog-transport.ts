import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {FounderPinoriaWardCatalogService,type WardCatalogStatus,type WardGender,type WardItemType,type WardRenderMode,type WardSlot,type WardWearableKind} from "../../modules/pinoria/application/founder-pinoria-ward-catalog-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";

type Result={status:number;body:{data:unknown}};
type Permission="pinoria.ward.catalog.view"|"pinoria.ward.catalog.manage"|"pinoria.ward.catalog.publish";

export async function dispatchPinoriaWardCatalogTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");
  if(!path.startsWith("pinoria/ward/catalog"))return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),service=new FounderPinoriaWardCatalogService(env.DB);

  if(path==="pinoria/ward/catalog"&&method==="GET"){
    await authorize(access,principal,"pinoria.ward.catalog.view");
    return ok(await service.catalog());
  }
  const itemMatch=/^pinoria\/ward\/catalog\/items(?:\/([0-9a-f-]{36}))?$/.exec(path);
  if(itemMatch&&method==="POST"&&!itemMatch[1]){
    await authorize(access,principal,"pinoria.ward.catalog.manage");
    return created(await service.createItem(context,itemDraft(body)));
  }
  if(itemMatch?.[1]&&method==="PATCH"){
    const status=catalogStatus(body.status);
    await authorize(access,principal,status==="DRAFT"?"pinoria.ward.catalog.manage":"pinoria.ward.catalog.publish");
    return ok(await service.updateItem(context,id<"pinoria_wearable_item">(itemMatch[1]),integer(body.expectedVersion),itemEdit(body,status)));
  }

  const variantMatch=/^pinoria\/ward\/catalog\/variants(?:\/([0-9a-f-]{36}))?$/.exec(path);
  if(variantMatch&&method==="POST"&&!variantMatch[1]){
    await authorize(access,principal,"pinoria.ward.catalog.manage");
    return created(await service.createVariant(context,variantDraft(body)));
  }
  if(variantMatch?.[1]&&method==="PATCH"){
    const status=catalogStatus(body.status);
    await authorize(access,principal,status==="DRAFT"?"pinoria.ward.catalog.manage":"pinoria.ward.catalog.publish");
    return ok(await service.updateVariant(context,id<"pinoria_wearable_variant">(variantMatch[1]),integer(body.expectedVersion),variantEdit(body,status)));
  }
  return null;
}
function itemDraft(body:Record<string,unknown>){return{key:string(body.key),displayName:string(body.displayName),descriptionText:text(body.descriptionText),itemType:itemType(body.itemType),wearableKind:wearableKind(body.wearableKind),slot:slot(body.slot),collectionKey:nullable(body.collectionKey),seasonKey:nullable(body.seasonKey),gender:gender(body.gender),rarityStars:stars(body.rarityStars),tags:strings(body.tags),metadata:optionalObject(body.metadata)};}
function itemEdit(body:Record<string,unknown>,status:WardCatalogStatus){return{displayName:string(body.displayName),descriptionText:text(body.descriptionText),itemType:itemType(body.itemType),wearableKind:wearableKind(body.wearableKind),slot:slot(body.slot),collectionKey:nullable(body.collectionKey),seasonKey:nullable(body.seasonKey),gender:gender(body.gender),rarityStars:stars(body.rarityStars),tags:strings(body.tags),metadata:optionalObject(body.metadata),status,defaultVariantId:body.defaultVariantId==null?null:id<"pinoria_wearable_variant">(body.defaultVariantId)};}
function variantDraft(body:Record<string,unknown>){return{key:string(body.key),wearableId:id<"pinoria_wearable_item">(body.wearableId),displayName:string(body.displayName),renderMode:renderMode(body.renderMode),assetKey:nullable(body.assetKey),posterAssetKey:nullable(body.posterAssetKey),renderMetadata:optionalObject(body.renderMetadata),assetRevision:nullable(body.assetRevision),assetChecksum:nullable(body.assetChecksum),metadata:optionalObject(body.metadata)};}
function variantEdit(body:Record<string,unknown>,status:WardCatalogStatus){return{displayName:string(body.displayName),renderMode:renderMode(body.renderMode),assetKey:nullable(body.assetKey),posterAssetKey:nullable(body.posterAssetKey),renderMetadata:optionalObject(body.renderMetadata),assetRevision:nullable(body.assetRevision),assetChecksum:nullable(body.assetChecksum),metadata:optionalObject(body.metadata),status};}

async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission){await access.authorizeSurfaceEntry(principal,"BO");await access.authorizeFeatureEntry(principal,permission);}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function optionalObject(value:unknown):Record<string,unknown>|undefined{return value===undefined?undefined:objectBody(value);}
function string(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function text(value:unknown):string{if(typeof value!=="string")invalid("Text field is invalid");return value;}
function nullable(value:unknown):string|null{if(value===undefined||value===null||value==="")return null;return string(value);}
function integer(value:unknown):number{if(!Number.isSafeInteger(value)||Number(value)<1)invalid("Positive integer is required");return Number(value);}
function stars(value:unknown):number{const result=integer(value);if(result>5)invalid("Rarity stars must be 1..5");return result;}
function strings(value:unknown):string[]{if(value===undefined)return[];if(!Array.isArray(value)||value.some(entry=>typeof entry!=="string"||!entry.trim()))invalid("String array is invalid");return value.map(entry=>(entry as string).trim());}
function slot(value:unknown):WardSlot|null{if(value===undefined||value===null||value==="")return null;const result=string(value);if(!["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"].includes(result))invalid("Wearable slot is invalid");return result as WardSlot;}
function itemType(value:unknown):WardItemType{const result=string(value);if(!["WEARABLE","ACCESSORY"].includes(result))invalid("Ward item type is invalid");return result as WardItemType;}
function wearableKind(value:unknown):WardWearableKind|null{if(value===undefined||value===null||value==="")return null;const result=string(value);if(!["STANDARD","AURA_BACK","AURA_GROUND","PATH_MARK"].includes(result))invalid("Wearable kind is invalid");return result as WardWearableKind;}
function gender(value:unknown):WardGender{const result=string(value);if(!["ALL","FEMALE","MALE"].includes(result))invalid("Wearable gender is invalid");return result as WardGender;}
function renderMode(value:unknown):WardRenderMode{const result=string(value);if(!["LAYER","STANDALONE","WEBM"].includes(result))invalid("Render mode is invalid");return result as WardRenderMode;}
function catalogStatus(value:unknown):WardCatalogStatus{const result=string(value);if(!["DRAFT","ACTIVE","ARCHIVED"].includes(result))invalid("Catalog status is invalid");return result as WardCatalogStatus;}
function id<T extends string>(value:unknown):CanonicalId<T>{try{return parseCanonicalId<T>(string(value));}catch{invalid("Canonical ID is invalid");}}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
