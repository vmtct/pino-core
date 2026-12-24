import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import {isPinoriaItemRarity} from "../../modules/pinoria/application/pinoria-item-rarity";
import { PinoriaItemService, resolveHeadwearLayers, validateHeadwearLayers, type HeadwearLayers, resolveCloseEyeAsset, type CommandEvidence, type PinoriaItemInput, type PinoriaItemAsset } from "../../modules/pinoria/application/pinoria-item-service";
import { PinoriaSetService, type PinoriaSetInput } from "../../modules/pinoria/application/pinoria-set-service";
import { imageCanvas } from "../../modules/pinoria/domain/pinoria-item-image-canvas";
import { R2MediaStorage } from "../../modules/media/infrastructure/r2/r2-media-storage";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "../bo/bo-transport";

type Result={status:number;body:{data:unknown}};
type Permission="pinoria.item.view"|"pinoria.item.manage";
const MAX_UPLOAD_BYTES=10*1024*1024;

/** Private HO control-plane contract.  It is intentionally not a Ward/Variant API. */
export async function dispatchPinoriaItemTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");if(!path.startsWith("pinoria/items"))return null;
  if(principal.externalProvider!=="local_password")throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Pinoria Item V1 requires a canonical authenticated HO session",category:"forbidden",httpStatus:403});
  await access.authorizeFounderHo(principal);
  const method=request.method.toUpperCase(),body=method==="GET"?{}:objectBody(request.body),service=new PinoriaItemService(env.DB),sets=new PinoriaSetService(env.DB,env.MEDIA);
  if(path==="pinoria/items/gift-audiences"&&context.environment==="staging"){
    if(method==="GET"){
      await authorize(access,principal,"pinoria.item.view");
      return ok((await env.DB.prepare("SELECT i.id,i.item_key AS key,i.revision,g.audience FROM pinoria_items i LEFT JOIN pinoria_gift_audience g ON g.item_id=i.id ORDER BY i.id").all()).results);
    }
    if(method!=="POST")return null;
    await authorize(access,principal,"pinoria.item.manage");
    if(!Array.isArray(body.items)||!body.items.length||body.items.length>500)invalid("Expected 1-500 items");
    const items=body.items.map(raw=>{
      const x=objectBody(raw);
      if(!["MALE","FEMALE","ALL",null].includes(x.audience as string|null)||!["MALE","FEMALE","ALL",null].includes(x.previous as string|null))invalid("Invalid gift audience");
      return {id:canonical<"pinoria_item">(string(x.id)),key:string(x.key),revision:positive(x.revision),previous:x.previous,audience:x.audience};
    });
    if(new Set(items.map(x=>x.id)).size!==items.length)invalid("Duplicate item");
    const ev=await evidence(request,"PIS_AUDIENCE",items,principal.userId);
    try{
      await env.DB.prepare("INSERT INTO pinoria_gift_sync(command_id,fingerprint,actor_id,items,created_at) VALUES(?,?,?,?,?) ON CONFLICT(command_id) DO NOTHING")
       .bind(ev.idempotencyKeyHash,ev.requestFingerprint,principal.userId,JSON.stringify(items),new Date().toISOString()).run();
    }catch(e){if(String(e).includes("GIFT_SYNC_STALE"))conflict("Refresh Staging catalog");throw e;}
    const receipt=await env.DB.prepare("SELECT fingerprint FROM pinoria_gift_sync WHERE command_id=?").bind(ev.idempotencyKeyHash).first<{fingerprint:string}>();
    if(receipt?.fingerprint!==ev.requestFingerprint)conflict("Different sync payload");
    return ok({count:items.length});
  }
  if(path==="pinoria/items/uploads"&&method==="POST"){
    await authorize(access,principal,"pinoria.item.manage");return upload(env,principal,request,body);
  }
  if(path==="pinoria/items"&&method==="GET"){await authorize(access,principal,"pinoria.item.view");return ok(await service.list());}
  if(path==="pinoria/items"&&method==="POST"){
    await authorize(access,principal,"pinoria.item.manage");
    if(body.type==="SET")return created(await sets.create(context,principal.userId,await evidence(request,"CREATE",body,principal.userId),setInput(body)));
    const input=itemInput(body);await requireOwnedUpload(env.MEDIA,input.asset);await requirePair(env.MEDIA,input.asset,input.closeEyeAsset);
    await requireLayers(env.MEDIA,input.slot,input.asset,input.headwearLayers);
    return created(await service.create(context,principal.userId,await evidence(request,"CREATE",body,principal.userId),input));
  }
  const match=/^pinoria\/items\/([0-9a-f-]{36})(?:\/(publish|unpublish|delete-draft|media|draft-media|close-eye-media|draft-close-eye-media|(?:draft-)?headwear-(?:front|back)-media))?$/.exec(path);if(!match)return null;
  const id=canonical<"pinoria_item">(match[1]!);
  if(method==="GET"&&!match[2]){await authorize(access,principal,"pinoria.item.view");const item=await service.get(id);return ok(item.type==="SET"?await sets.get(id):item);}
  if(method==="GET"&&(["media","draft-media","close-eye-media","draft-close-eye-media","headwear-front-media","headwear-back-media","draft-headwear-front-media","draft-headwear-back-media"].includes(match[2]??""))){
    await authorize(access,principal,"pinoria.item.view");
    const item=await service.get(id);
    if(item.type==="SET")throw new DomainError({code:ErrorCode.NotFound,message:"SET owns no media asset",category:"not_found",httpStatus:404});
    const layers=match[2]?.startsWith("draft-")?item.pendingDraft?.headwearLayers:item.headwearLayers;
    const asset=match[2]?.endsWith("headwear-front-media")?layers?.front:match[2]?.endsWith("headwear-back-media")?layers?.back:match[2]==="draft-close-eye-media"?item.pendingDraft?.closeEyeAsset:match[2]==="close-eye-media"?item.closeEyeAsset:match[2]==="draft-media"?item.pendingDraft?.asset:item.asset;
    if(!asset)throw new DomainError({code:ErrorCode.NotFound,message:"Item draft media not found",category:"not_found",httpStatus:404});
    const object=await env.MEDIA.get(asset.key);
    if(!object||object.size!==asset.byteSize||object.httpMetadata?.contentType!==asset.mimeType||
       object.customMetadata?.source!=="PNR-ITEM/V1"||object.customMetadata?.contentSha256!==asset.sha256)
      throw new DomainError({code:ErrorCode.NotFound,message:"Item media unavailable",category:"not_found",httpStatus:404});
    const bytes=new Uint8Array(await object.arrayBuffer());
    if(bytes.byteLength!==asset.byteSize||bytes.byteLength>MAX_UPLOAD_BYTES)invalid("Invalid stored Item media");
    let binary="";for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return ok({mimeType:asset.mimeType,byteSize:bytes.length,bytesBase64:btoa(binary)});
  }
  if(method==="PATCH"&&!match[2]){
    await authorize(access,principal,"pinoria.item.manage");const current=await service.get(id);
    if(current.type==="SET")return ok(await sets.update(context,principal.userId,id,positive(body.expectedRevision),await evidence(request,"UPDATE",body,principal.userId),setInput(body)));
    const input=itemInput(body);await requireOwnedUpload(env.MEDIA,input.asset);await requirePair(env.MEDIA,input.asset,resolveCloseEyeAsset(input,current.pendingDraft??current));
    await requireLayers(env.MEDIA,input.slot,input.asset,resolveHeadwearLayers(input,current.pendingDraft??current));
    return ok(await service.update(context,principal.userId,id,positive(body.expectedRevision),await evidence(request,"UPDATE",body,principal.userId),input));
  }
  if(method==="POST"&&match[2]==="delete-draft"){
    await authorize(access,principal,"pinoria.item.manage");
    if(Object.keys(body).length!==1||!("expectedRevision" in body))invalid("Only expectedRevision is accepted");
    return ok(await sets.deleteDraft(context,principal.userId,id,positive(body.expectedRevision),
      await evidence(request,"DELETE_DRAFT",body,principal.userId)));
  }
  if(method==="POST"&&(match[2]==="publish"||match[2]==="unpublish")){
    await authorize(access,principal,"pinoria.item.manage");const current=await service.get(id);
    const action=match[2]==="publish"?"PUBLISH" as const:"UNPUBLISH" as const;
    const proof=await evidence(request,action,body,principal.userId),revision=positive(body.expectedRevision);
    if(current.type==="SET")return ok(await sets.transition(context,principal.userId,id,revision,proof,action));
    if(action==="PUBLISH"){const effective=current.pendingDraft??current;const asset=effective.asset;if(!asset)invalid("Item asset missing");await requireOwnedUpload(env.MEDIA,asset);await requirePair(env.MEDIA,asset,effective.closeEyeAsset);await requireLayers(env.MEDIA,effective.slot??"",asset,effective.headwearLayers);}
    return ok(await service.transition(context,principal.userId,id,revision,proof,action));
  }
  return null;
}
async function upload(env:Env,principal:AccessPrincipal,request:BoAccessRequest,body:Record<string,unknown>):Promise<Result>{
  if(!(body.bytes instanceof ArrayBuffer)||body.bytes.byteLength<1||body.bytes.byteLength>MAX_UPLOAD_BYTES)invalid("Item upload must be 1 byte to 10 MB");
  const mimeType=mime(body.mimeType);validateImage(new Uint8Array(body.bytes),mimeType);const fileName=string(body.fileName),key=requiredKey(request),keyHash=await sha256(`${principal.userId}\n${key}`),contentHash=await sha256Bytes(body.bytes),fingerprint=await sha256(`${principal.userId}\n${mimeType}\n${fileName}\n${contentHash}`),extension=mimeType==="image/png"?"png":"webp",objectKey=`pinoria/item/uploads/${keyHash}.${extension}`,storage=new R2MediaStorage(env.MEDIA);
  const prior=await storage.head(objectKey);if(prior)return replay(prior,fingerprint,mimeType,body.bytes.byteLength,contentHash);
  try { const stored=await storage.putIfAbsent({objectKey,body:body.bytes,mimeType,customMetadata:{source:"PNR-ITEM/V1",fileName,idempotencyKeyHash:keyHash,requestFingerprint:fingerprint,contentSha256:contentHash,actorUserId:principal.userId}}); if(stored)return created(result(stored,mimeType,contentHash)); }
  catch(error){const raced=await storage.head(objectKey);if(!raced)throw error;return replay(raced,fingerprint,mimeType,body.bytes.byteLength,contentHash);}
  const raced=await storage.head(objectKey);if(!raced)throw new Error("Item conditional upload returned no object");return replay(raced,fingerprint,mimeType,body.bytes.byteLength,contentHash);
}
async function requireOwnedUpload(bucket:R2Bucket,asset:PinoriaItemInput["asset"]){const item=await new R2MediaStorage(bucket).head(asset.key);if(!item||item.mimeType!==asset.mimeType||item.byteSize!==asset.byteSize||item.customMetadata.source!=="PNR-ITEM/V1"||item.customMetadata.contentSha256!==asset.sha256)invalid("Item asset must reference a validated PNR-ITEM/V1 upload");}
function layerInput(value:unknown){
  if(value===null)return null;
  const pair=objectBody(value);
  function read(value:unknown){
    const a=objectBody(value);
    return {key:string(a.key),mimeType:mime(a.mimeType),byteSize:positive(a.byteSize),sha256:string(a.sha256)};
  }
  return {sourceSha256:string(pair.sourceSha256),front:read(pair.front),back:read(pair.back)};
}
async function requireLayers(bucket:R2Bucket,slot:string,base:PinoriaItemAsset,pair?:HeadwearLayers|null){
  if(!pair)return;
  validateHeadwearLayers(slot,base,pair);
  await requirePair(bucket,base,pair.front);
  await requirePair(bucket,base,pair.back);
}
async function requirePair(bucket:R2Bucket,base:PinoriaItemAsset,eye?:PinoriaItemAsset|null){
  if(!eye)return;
  await requireOwnedUpload(bucket,eye);
  const canvas=async(asset:PinoriaItemAsset)=>{
    const stored=await bucket.get(asset.key);
    if(!stored||stored.size!==asset.byteSize||stored.httpMetadata?.contentType!==asset.mimeType||stored.customMetadata?.source!=="PNR-ITEM/V1"||stored.customMetadata?.contentSha256!==asset.sha256)invalid("Item pair media unavailable");
    const bytes=await stored.arrayBuffer();
    if(bytes.byteLength!==asset.byteSize||bytes.byteLength>MAX_UPLOAD_BYTES||await sha256Bytes(bytes)!==asset.sha256)invalid("Item pair media integrity mismatch");
    const result=imageCanvas(new Uint8Array(bytes),asset.mimeType);
    if(!result)invalid("Item pair image dimensions unavailable");
    return result;
  };
  const a=await canvas(base),b=await canvas(eye);
  if(a.width!==b.width||a.height!==b.height)invalid("Paired images must have identical dimensions");
}
async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission){await access.authorize(principal,permission,{});}
function itemInput(body:Record<string,unknown>):PinoriaItemInput{if(body.rarity!==undefined&&body.rarity!==null&&!isPinoriaItemRarity(body.rarity))invalid("Invalid Item rarity");if(body.checkInItem!==undefined&&typeof body.checkInItem!=="boolean")invalid("Invalid Check-in Item");const asset=objectBody(body.asset);const close=body.closeEyeAsset===undefined?undefined:body.closeEyeAsset===null?null:objectBody(body.closeEyeAsset);if(close&&body.slot!=="FACE")invalid("Close Eye applies only to FACE");return{...(body.headwearLayers===undefined?{}:{headwearLayers:layerInput(body.headwearLayers)}),key:string(body.key),displayName:string(body.displayName),type:itemType(body.type),slot:itemSlot(body.slot),asset:{key:string(asset.key),mimeType:mime(asset.mimeType),byteSize:positive(asset.byteSize),sha256:string(asset.sha256)},...(close===undefined?{}:{closeEyeAsset:close===null?null:{key:string(close.key),mimeType:mime(close.mimeType),byteSize:positive(close.byteSize),sha256:string(close.sha256)}}),positionX:number(body.positionX),positionY:number(body.positionY),scale:number(body.scale),rotationDegrees:body.rotationDegrees===null||body.rotationDegrees===undefined?null:number(body.rotationDegrees),...(typeof body.checkInItem==="boolean"?{checkInItem:body.checkInItem}:{}),...(body.rarity===null||isPinoriaItemRarity(body.rarity)?{rarity:body.rarity}:{}),...(body.variantOfItemId===undefined?{}:{variantOfItemId:body.variantOfItemId===null?null:canonical<"pinoria_item">(string(body.variantOfItemId))})};}
function setInput(body:Record<string,unknown>):PinoriaSetInput{
  if(body.headwearLayers!==undefined)invalid("SET cannot own headwear layers");
  if(body.closeEyeAsset!==undefined)invalid("SET has no Close Eye asset");
  if(body.checkInItem!==undefined)invalid("Check-in Item applies only to WEARABLE or ACCESSORY");
  if(body.rarity!==undefined)invalid("Rarity applies only to WEARABLE or ACCESSORY");
  if(body.type!=="SET"||typeof body.starterEligible!=="boolean"||!Array.isArray(body.memberItemIds))invalid("Invalid SET input");
  return {type:"SET",key:string(body.key),displayName:string(body.displayName),starterEligible:body.starterEligible,
    memberItemIds:body.memberItemIds.map((v:unknown)=>canonical<"pinoria_item">(string(v))),
    ...(body.description===undefined?{}:{description:setDescription(body.description)}),
    ...(body.variantOfItemId===undefined?{}:{variantOfItemId:body.variantOfItemId===null?null:canonical<"pinoria_item">(string(body.variantOfItemId))})};
}
function setDescription(value:unknown):string|null{
  if(value===null)return null;
  if(typeof value!=="string"||value.length>1000)invalid("SET Description must be at most 1000 characters");
  return value.trim()||null;
}
async function evidence(request:BoAccessRequest,scope:string,body:unknown,actorUserId:string):Promise<CommandEvidence>{const key=requiredKey(request);return{idempotencyKeyHash:await sha256(`${actorUserId}\n${key}`),requestFingerprint:await sha256(JSON.stringify({scope,method:request.method.toUpperCase(),path:request.path,body}))};}
function requiredKey(request:BoAccessRequest){const key=request.idempotencyKey?.trim();if(!key||key.length>160)invalid("Idempotency-Key is required");return key;}
function result(stored:{objectKey:string;byteSize:number},mimeType:"image/png"|"image/webp",sha256:string){return{key:stored.objectKey,mimeType,byteSize:stored.byteSize,sha256};}
function replay(stored:{mimeType:string|null;byteSize:number;customMetadata:Readonly<Record<string,string>>;objectKey:string},fingerprint:string,mimeType:"image/png"|"image/webp",size:number,sha256:string):Result{if(stored.customMetadata.requestFingerprint!==fingerprint||stored.customMetadata.contentSha256!==sha256||stored.mimeType!==mimeType||stored.byteSize!==size)conflict("Idempotency key was reused with different upload");return created(result(stored,mimeType,sha256));}
function validateImage(bytes:Uint8Array,mimeType:string){if(mimeType==="image/png"){const sig=[137,80,78,71,13,10,26,10];if(bytes.length<8||sig.some((b,i)=>bytes[i]!==b))invalid("Upload bytes do not match PNG");return;}if(bytes.length<12||String.fromCharCode(...bytes.slice(8,12))!=="WEBP")invalid("Upload bytes do not match WebP");}
function mime(value:unknown):"image/png"|"image/webp"{if(value==="image/png"||value==="image/webp")return value;invalid("Item image must be PNG or WebP");}
function objectBody(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown){if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}function positive(value:unknown){if(!Number.isSafeInteger(value)||Number(value)<1)invalid("Positive integer is required");return Number(value);}function number(value:unknown){if(typeof value!=="number"||!Number.isFinite(value))invalid("Finite number is required");return value;}function canonical<T extends string>(value:string):CanonicalId<T>{try{return parseCanonicalId<T>(value);}catch{invalid("Canonical ID is invalid");}}
function ok(data:unknown):Result{return{status:200,body:{data}};}function created(data:unknown):Result{return{status:201,body:{data}};}function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
async function sha256(value:string){return hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));}async function sha256Bytes(value:ArrayBuffer){return hex(await crypto.subtle.digest("SHA-256",value));}function hex(value:ArrayBuffer){return Array.from(new Uint8Array(value),b=>b.toString(16).padStart(2,"0")).join("");}

function itemType(x:unknown):"WEARABLE"|"ACCESSORY"{if(x==="WEARABLE"||x==="ACCESSORY")return x;invalid("Invalid item type");}
function itemSlot(x:unknown):"HAIR"|"FACE"|"HEADWEAR"|"OUTFIT"|"BACK"|"AURA_BACK"|"AURA_GROUND"|"PATH_MARK"{if(["HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"].includes(String(x)))return x as ReturnType<typeof itemSlot>;invalid("Invalid Item slot");}
