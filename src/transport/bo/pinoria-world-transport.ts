import {blocksLegacyWorldDefinitionWrite} from "./world-definition-boundary";
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PinoriaWorldService, type PinoriaWorldMediaType, type PinoriaWorldStatus, type PinoriaWorldType } from "../../modules/pinoria/application/pinoria-world-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId, type CanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";
import { R2MediaStorage } from "../../modules/media/infrastructure/r2/r2-media-storage";

type Result={status:number;body:{data:unknown}};
type Permission=
  |"pinoria.world.view"|"pinoria.world.manage"|"pinoria.world.delete"
  |"pinoria.world.instance.view"|"pinoria.world.instance.grant"|"pinoria.world.instance.configure"
  |"pinoria.world.instance.set_live"|"pinoria.world.instance.revoke"|"pinoria.world.instance.delete";

export async function dispatchPinoriaWorldTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");if(!path.startsWith("pinoria/worlds"))return null;
  requireLocalPasswordPrincipal(principal);
  if(blocksLegacyWorldDefinitionWrite(path,request.method.toUpperCase()))throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"World definition writes are restricted to Head Office",category:"forbidden",httpStatus:403});
  const method=request.method.toUpperCase(),body=objectBody(request.body),service=new PinoriaWorldService(env.DB);

  if(path==="pinoria/worlds/media"&&method==="POST"){
    await authorize(access,principal,"pinoria.world.manage");
    if(!(body.bytes instanceof ArrayBuffer)||body.bytes.byteLength<1||body.bytes.byteLength>25*1024*1024)invalid("World media must be between 1 byte and 25 MB");
    const mimeType=string(body.mimeType);if(!["image/png","video/webm"].includes(mimeType))invalid("World media must be PNG or WEBM");
    validateWorldMediaBytes(body.bytes,mimeType);
    const replayKey=request.idempotencyKey?.trim();if(!replayKey)invalid("World media idempotency key is required");
    const fileName=string(body.fileName),extension=mimeType==="video/webm"?"webm":"png",keyHash=await sha256(replayKey),contentSha256=await sha256Bytes(body.bytes),requestFingerprint=await sha256(`${principal.userId}\n${mimeType}\n${fileName}\n${contentSha256}`),objectKey=`pinoria/world/uploads/${keyHash}.${extension}`,storage=new R2MediaStorage(env.MEDIA);
    const metadata={source:"PNR-WORLD/V1",fileName,idempotencyKeyHash:keyHash,requestFingerprint,contentSha256,actorUserId:principal.userId};
    const prior=await storage.head(objectKey);if(prior)return mediaReplay(prior,requestFingerprint,mimeType,body.bytes.byteLength);
    try{const stored=await storage.putIfAbsent({objectKey,body:body.bytes,mimeType,customMetadata:metadata});if(stored)return created(mediaResult(stored,mimeType));}
    catch(error){const raced=await storage.head(objectKey);if(!raced)throw error;return mediaReplay(raced,requestFingerprint,mimeType,body.bytes.byteLength);}
    const raced=await storage.head(objectKey);if(!raced)throw new Error("World media conditional write returned no object");return mediaReplay(raced,requestFingerprint,mimeType,body.bytes.byteLength);
  }
  if(path==="pinoria/worlds"&&method==="GET"){await authorize(access,principal,"pinoria.world.view");return ok(await service.catalog());}
  if(path==="pinoria/worlds"&&method==="POST"){
    await authorize(access,principal,"pinoria.world.manage");
    return created(await service.createWorld(context,principal.userId,{key:string(body.key),displayName:optionalText(body.displayName)??"",descriptionText:optionalText(body.descriptionText)??"",worldType:worldType(body.worldType),thumbnailAssetKey:nullable(body.thumbnailAssetKey),metadata:optionalObject(body.metadata)??{}}));
  }
  if(path==="pinoria/worlds/instances"&&method==="GET"){
    await authorize(access,principal,"pinoria.world.instance.view");
    const status=optionalText(body.status),sortDirection=optionalText(body.sortDirection);
    if(status&&!["LIVE","INACTIVE","REVOKED"].includes(status))invalid("Invalid status");
    if(sortDirection&&!["ASC","DESC"].includes(sortDirection))invalid("Invalid sort direction");
    return ok(await service.instanceDirectory({
      query:optionalText(body.query)??undefined,worldId:optionalText(body.worldId)??undefined,
      status:status as "LIVE"|"INACTIVE"|"REVOKED"|undefined,
      limit:body.limit===undefined?undefined:integer(body.limit),
      offset:body.offset===undefined?undefined:integer(body.offset),
      sortKey:optionalText(body.sortKey)??undefined,
      sortDirection:sortDirection as "ASC"|"DESC"|undefined
    }));
  }
  if(path==="pinoria/worlds/learners"&&method==="GET"){await authorize(access,principal,"pinoria.world.instance.view");return ok(await service.learners());}
  const learner=/^pinoria\/worlds\/learners\/([0-9a-f-]{36})$/.exec(path);
  if(learner&&method==="GET"){await authorize(access,principal,"pinoria.world.instance.view");return ok(await service.studentInstances(id<"student_profile">(learner[1])));}
  const live=/^pinoria\/worlds\/students\/([0-9a-f-]{36})\/live$/.exec(path);
  if(live&&method==="GET"){await authorize(access,principal,"pinoria.world.instance.view");return ok(await service.liveForStudent(id<"student_profile">(live[1])));}
  const grant=/^pinoria\/worlds\/learners\/([0-9a-f-]{36})\/instances$/.exec(path);
  if(grant&&method==="POST"){
    await authorize(access,principal,"pinoria.world.instance.grant");
    return created(await service.grantWorld(context,principal.userId,id<"student_profile">(grant[1]),id<"pinoria_world">(body.worldId),optionalText(body.displayLabel)??undefined));
  }

  const world=/^pinoria\/worlds\/([0-9a-f-]{36})$/.exec(path);
  if(world&&method==="PATCH"){
    await authorize(access,principal,"pinoria.world.manage");
    return ok(await service.updateWorld(context,id<"pinoria_world">(world[1]),{expectedVersion:positive(body.expectedVersion),displayName:body.displayName===undefined?undefined:text(body.displayName),descriptionText:body.descriptionText===undefined?undefined:text(body.descriptionText),worldType:body.worldType===undefined?undefined:worldType(body.worldType),thumbnailAssetKey:body.thumbnailAssetKey===undefined?undefined:nullable(body.thumbnailAssetKey),metadata:optionalObject(body.metadata),status:body.status===undefined?undefined:worldStatus(body.status)}));
  }
  if(world&&method==="DELETE"){
    await authorize(access,principal,"pinoria.world.delete");
    return ok(await service.deleteWorld(context,id<"pinoria_world">(world[1]),positive(body.expectedVersion),boolean(body.force,false)));
  }
  const createScene=/^pinoria\/worlds\/([0-9a-f-]{36})\/scenes$/.exec(path);
  if(createScene&&method==="POST"){
    await authorize(access,principal,"pinoria.world.manage");
    const character=body.character===undefined?undefined:objectBody(body.character),baseAssetKey=string(body.baseAssetKey);await requireWorldMediaReference(env.MEDIA,baseAssetKey,"PNG");
    return created(await service.createScene(context,id<"pinoria_world">(createScene[1]),{expectedWorldVersion:positive(body.expectedWorldVersion),key:string(body.key),displayName:optionalText(body.displayName)??"",descriptionText:optionalText(body.descriptionText)??"",sortOrder:optionalNonNegative(body.sortOrder),canvasWidth:integer(body.canvasWidth),canvasHeight:integer(body.canvasHeight),baseAssetKey,metadata:optionalObject(body.metadata)??{},character:character?{positionX:optionalNumber(character.positionX),positionY:optionalNumber(character.positionY),scale:optionalNumber(character.scale),zIndex:optionalInteger(character.zIndex)}:undefined}));
  }
  const scene=/^pinoria\/worlds\/scenes\/([0-9a-f-]{36})$/.exec(path);
  if(scene&&method==="PATCH"){
    await authorize(access,principal,"pinoria.world.manage");
    const baseAssetKey=body.baseAssetKey===undefined?undefined:string(body.baseAssetKey);if(baseAssetKey)await requireWorldMediaReference(env.MEDIA,baseAssetKey,"PNG");
    return ok(await service.updateScene(context,id<"pinoria_world_scene">(scene[1]),{expectedVersion:positive(body.expectedVersion),displayName:body.displayName===undefined?undefined:text(body.displayName),descriptionText:body.descriptionText===undefined?undefined:text(body.descriptionText),sortOrder:body.sortOrder===undefined?undefined:nonNegative(body.sortOrder),status:body.status===undefined?undefined:sceneStatus(body.status),canvasWidth:body.canvasWidth===undefined?undefined:integer(body.canvasWidth),canvasHeight:body.canvasHeight===undefined?undefined:integer(body.canvasHeight),baseAssetKey,metadata:optionalObject(body.metadata)}));
  }
  if(scene&&method==="DELETE"){
    await authorize(access,principal,"pinoria.world.delete");return ok(await service.deleteScene(context,id<"pinoria_world_scene">(scene[1]),positive(body.expectedVersion)));
  }
  const createLayer=/^pinoria\/worlds\/scenes\/([0-9a-f-]{36})\/layers$/.exec(path);
  if(createLayer&&method==="POST"){
    await authorize(access,principal,"pinoria.world.manage");
    const layerMediaType=mediaType(body.mediaType),assetKey=string(body.assetKey),posterAssetKey=nullable(body.posterAssetKey);await requireWorldMediaReference(env.MEDIA,assetKey,layerMediaType);if(posterAssetKey)await requireWorldMediaReference(env.MEDIA,posterAssetKey,"PNG");
    return created(await service.createMediaLayer(context,id<"pinoria_world_scene">(createLayer[1]),{expectedSceneVersion:positive(body.expectedSceneVersion),key:string(body.key),displayName:string(body.displayName),mediaType:layerMediaType,assetKey,posterAssetKey,positionX:optionalNumber(body.positionX),positionY:optionalNumber(body.positionY),scale:optionalNumber(body.scale),zIndex:optionalInteger(body.zIndex),enabled:optionalBoolean(body.enabled),metadata:optionalObject(body.metadata)??{}}));
  }
  const layer=/^pinoria\/worlds\/layers\/([0-9a-f-]{36})$/.exec(path);
  if(layer&&method==="PATCH"){
    await authorize(access,principal,"pinoria.world.manage");
    const nextMediaType=body.mediaType===undefined?undefined:mediaType(body.mediaType),nextAssetKey=body.assetKey===undefined?undefined:string(body.assetKey),nextPoster=body.posterAssetKey===undefined?undefined:nullable(body.posterAssetKey);if(nextAssetKey)await requireWorldMediaReference(env.MEDIA,nextAssetKey,nextMediaType??(nextAssetKey.endsWith(".webm")?"WEBM":"PNG"));if(nextPoster)await requireWorldMediaReference(env.MEDIA,nextPoster,"PNG");
    return ok(await service.updateLayer(context,id<"pinoria_world_scene_layer">(layer[1]),{expectedVersion:positive(body.expectedVersion),displayName:optionalText(body.displayName)??undefined,mediaType:nextMediaType,assetKey:nextAssetKey,posterAssetKey:nextPoster,positionX:number(body.positionX),positionY:number(body.positionY),scale:number(body.scale),zIndex:integer(body.zIndex),enabled:optionalBoolean(body.enabled),metadata:optionalObject(body.metadata)}));
  }
  if(layer&&method==="DELETE"){
    await authorize(access,principal,"pinoria.world.delete");return ok(await service.deleteLayer(context,id<"pinoria_world_scene_layer">(layer[1]),positive(body.expectedVersion)));
  }

  const instance=/^pinoria\/worlds\/instances\/([0-9a-f-]{36})$/.exec(path);
  if(instance&&method==="GET"){await authorize(access,principal,"pinoria.world.instance.view");return ok(await service.instance(id<"pinoria_world_instance">(instance[1])));}
  if(instance&&method==="DELETE"){await authorize(access,principal,"pinoria.world.instance.delete");return ok(await service.deleteInstance(context,id<"pinoria_world_instance">(instance[1])));}
  const command=/^pinoria\/worlds\/instances\/([0-9a-f-]{36})\/(set-live|revoke|reactivate)$/.exec(path);
  if(command&&method==="POST"){
    const instanceId=id<"pinoria_world_instance">(command[1]);
    if(command[2]==="set-live"){await authorize(access,principal,"pinoria.world.instance.set_live");return ok(await service.setLive(context,principal.userId,instanceId));}
    await authorize(access,principal,"pinoria.world.instance.revoke");
    return ok(command[2]==="revoke"?await service.revoke(context,principal.userId,instanceId):await service.reactivate(context,principal.userId,instanceId));
  }
  const sceneAccess=/^pinoria\/worlds\/instances\/([0-9a-f-]{36})\/scenes\/([0-9a-f-]{36})$/.exec(path);
  if(sceneAccess&&method==="PUT"){
    await authorize(access,principal,"pinoria.world.instance.configure");return ok(await service.setSceneAccess(context,principal.userId,id<"pinoria_world_instance">(sceneAccess[1]),id<"pinoria_world_scene">(sceneAccess[2]),boolean(body.accessible)));
  }
  const layerUnlock=/^pinoria\/worlds\/instances\/([0-9a-f-]{36})\/layers\/([0-9a-f-]{36})$/.exec(path);
  if(layerUnlock&&method==="PUT"){
    await authorize(access,principal,"pinoria.world.instance.configure");return ok(await service.setLayerUnlock(context,principal.userId,id<"pinoria_world_instance">(layerUnlock[1]),id<"pinoria_world_scene_layer">(layerUnlock[2]),boolean(body.unlocked)));
  }
  return null;
}

async function requireWorldMediaReference(bucket:R2Bucket,objectKey:string,mediaType:PinoriaWorldMediaType){const stored=await new R2MediaStorage(bucket).head(objectKey),mimeType=mediaType==="WEBM"?"video/webm":"image/png";if(!stored||stored.mimeType!==mimeType||stored.customMetadata.source!=="PNR-WORLD/V1"||!/^[0-9a-f]{64}$/.test(stored.customMetadata.contentSha256??""))invalid(`World ${mediaType} asset must reference a validated Pinoria World upload`);}
function requireLocalPasswordPrincipal(principal:AccessPrincipal){if(principal.externalProvider!=="local_password")throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Pinoria World V1 requires a canonical local-password BO session",category:"forbidden",httpStatus:403});}
async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission){await access.authorizeSurfaceEntry(principal,"BO");await access.authorize(principal,permission,{});}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function optionalObject(value:unknown):Record<string,unknown>|undefined{return value===undefined?undefined:objectBody(value);}
function string(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function text(value:unknown):string{if(typeof value!=="string")invalid("Text field is invalid");return value;}
function optionalText(value:unknown):string|null{if(value===undefined||value===null)return null;if(typeof value!=="string")invalid("Text field is invalid");return value;}
function nullable(value:unknown):string|null{if(value===undefined||value===null||value==="")return null;return string(value);}
function integer(value:unknown):number{if(!Number.isSafeInteger(value))invalid("Integer is required");return Number(value);}
function positive(value:unknown):number{const result=integer(value);if(result<1)invalid("Positive integer is required");return result;}
function nonNegative(value:unknown):number{const result=integer(value);if(result<0)invalid("Non-negative integer is required");return result;}
function optionalNonNegative(value:unknown):number|undefined{return value===undefined?undefined:nonNegative(value);}
function number(value:unknown):number{if(typeof value!=="number"||!Number.isFinite(value))invalid("Number is required");return value;}
function optionalNumber(value:unknown):number|undefined{return value===undefined?undefined:number(value);}
function optionalInteger(value:unknown):number|undefined{return value===undefined?undefined:integer(value);}
function boolean(value:unknown,fallback?:boolean):boolean{if(value===undefined&&fallback!==undefined)return fallback;if(typeof value!=="boolean")invalid("Boolean is required");return value;}
function optionalBoolean(value:unknown):boolean|undefined{return value===undefined?undefined:boolean(value);}
function validateWorldMediaBytes(buffer:ArrayBuffer,mimeType:string){const bytes=new Uint8Array(buffer);const valid=mimeType==="image/png"?isPng(bytes):isWebm(bytes);if(!valid)invalid(`World media bytes do not match ${mimeType}`);}
function isPng(bytes:Uint8Array):boolean{const signature=[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a];if(bytes.length<33||signature.some((value,index)=>bytes[index]!==value))return false;let offset=8,first=true;while(offset+12<=bytes.length){const length=readU32(bytes,offset);if(length>bytes.length-offset-12)return false;const type=String.fromCharCode(bytes[offset+4]!,bytes[offset+5]!,bytes[offset+6]!,bytes[offset+7]!);if(first){if(type!=="IHDR"||length!==13||readU32(bytes,offset+8)<1||readU32(bytes,offset+12)<1)return false;first=false;}if(type==="IEND")return length===0&&offset+12===bytes.length;offset+=12+length;}return false;}
function isWebm(bytes:Uint8Array):boolean{if(bytes.length<12||bytes[0]!==0x1a||bytes[1]!==0x45||bytes[2]!==0xdf||bytes[3]!==0xa3)return false;const pattern=[0x42,0x82,0x84,0x77,0x65,0x62,0x6d],limit=Math.min(bytes.length,4096);outer:for(let i=4;i<=limit-pattern.length;i++){for(let j=0;j<pattern.length;j++)if(bytes[i+j]!==pattern[j])continue outer;return true;}return false;}
function readU32(bytes:Uint8Array,offset:number):number{return (((bytes[offset]??0)*0x1000000)+((bytes[offset+1]??0)<<16)+((bytes[offset+2]??0)<<8)+(bytes[offset+3]??0))>>>0;}
function worldType(value:unknown):PinoriaWorldType{const result=string(value);if(!["CORE","SUMMER","SPECIAL","OTHER"].includes(result))invalid("World type is invalid");return result as PinoriaWorldType;}
function worldStatus(value:unknown):PinoriaWorldStatus{const result=string(value);if(!["DRAFT","ACTIVE","ARCHIVED"].includes(result))invalid("World status is invalid");return result as PinoriaWorldStatus;}
function sceneStatus(value:unknown):"ACTIVE"|"DISABLED"{const result=string(value);if(result!=="ACTIVE"&&result!=="DISABLED")invalid("Scene status is invalid");return result;}
function mediaType(value:unknown):PinoriaWorldMediaType{const result=string(value);if(result!=="PNG"&&result!=="WEBM")invalid("Media type is invalid");return result;}
function id<T extends string>(value:unknown):CanonicalId<T>{try{return parseCanonicalId<T>(string(value));}catch{invalid("Canonical ID is invalid");}}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function replayConflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"World media idempotency key was reused with a different payload",category:"conflict",httpStatus:409});}
function mediaResult(stored:{objectKey:string;byteSize:number;uploadedAt:Date},mimeType:string){return{objectKey:stored.objectKey,byteSize:stored.byteSize,uploadedAt:stored.uploadedAt.toISOString(),mediaType:mimeType==="video/webm"?"WEBM":"PNG"};}
function mediaReplay(stored:{objectKey:string;byteSize:number;uploadedAt:Date;mimeType:string|null;customMetadata:Readonly<Record<string,string>>},fingerprint:string,mimeType:string,byteSize:number):Result{if(stored.customMetadata.requestFingerprint!==fingerprint||stored.mimeType!==mimeType||stored.byteSize!==byteSize)replayConflict();return created(mediaResult(stored,mimeType));}

async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return hex(digest);}
async function sha256Bytes(value:ArrayBuffer){return hex(await crypto.subtle.digest("SHA-256",value));}
function hex(value:ArrayBuffer){return Array.from(new Uint8Array(value),byte=>byte.toString(16).padStart(2,"0")).join("");}
