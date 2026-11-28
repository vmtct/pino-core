/** PAP-2097/PAP-2139: private HO definition transport. No BO dispatch. */
import {R2MediaStorage} from "../../modules/media/infrastructure/r2/r2-media-storage";
import {saveHoWorldScene} from "../../modules/pinoria/application/world-scene-save-service";
import {uploadHoWorldMedia} from "../../modules/pinoria/application/world-ho-media";
import {readHoWorldHistory} from "../../modules/pinoria/application/world-history";
import {projectHoWorldAudit} from "../../modules/pinoria/application/world-audit-projection";
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PinoriaWorldService,type PinoriaWorldType,type UpdateWorldInput,type CreateSceneInput} from "../../modules/pinoria/application/pinoria-world-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "../bo/bo-transport";

function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
export function parseHoWorldCreate(body:unknown){
 if(!body||typeof body!=="object"||Array.isArray(body))invalid("Expected World input");
 const b=body as Record<string,unknown>;
 if(Object.keys(b).some(k=>!["key","displayName","worldType","descriptionText"].includes(k)))invalid("Unsupported World field");
 const key=typeof b.key==="string"?b.key.trim().toLowerCase():"",displayName=typeof b.displayName==="string"?b.displayName.trim():"";
 if(!/^[a-z0-9][a-z0-9-]{1,63}$/.test(key)||!displayName||displayName.length>140)invalid("Invalid World name or key");
 if(typeof b.worldType!=="string"||!["CORE","SUMMER","SPECIAL","OTHER"].includes(b.worldType))invalid("Invalid World type");
 if(b.descriptionText!==undefined&&b.descriptionText!=="")invalid("Description editing is outside FSG2");
 return {key,displayName,worldType:b.worldType as PinoriaWorldType,descriptionText:""};
}
/** PAP-2139: exact HO metadata patch, using the existing World CAS/audit service. */
export function parseHoWorldUpdate(body:unknown):UpdateWorldInput{
 if(!body||typeof body!=="object"||Array.isArray(body))invalid("Expected World update input");
 const b=body as Record<string,unknown>;
 if(Object.keys(b).some(k=>!["expectedVersion","displayName","worldType","descriptionText"].includes(k)))invalid("Unsupported World update field");
 if(typeof b.expectedVersion!=="number"||!Number.isSafeInteger(b.expectedVersion)||b.expectedVersion<1)invalid("Invalid World version");
 const result:UpdateWorldInput={expectedVersion:b.expectedVersion};
 if("displayName" in b){if(typeof b.displayName!=="string"||!b.displayName.trim()||b.displayName.trim().length>140)invalid("Invalid World name");result.displayName=b.displayName.trim();}
 if("worldType" in b){if(typeof b.worldType!=="string"||!["CORE","SUMMER","SPECIAL","OTHER"].includes(b.worldType))invalid("Invalid World type");result.worldType=b.worldType as PinoriaWorldType;}
 if("descriptionText" in b){if(typeof b.descriptionText!=="string"||b.descriptionText.length>2000)invalid("Invalid World description");result.descriptionText=b.descriptionText.trim();}
 if(Object.keys(result).length===1)invalid("No World fields to update");
 return result;
}


function parseHoSceneCreate(body:unknown):CreateSceneInput{
 if(!body||typeof body!=="object"||Array.isArray(body))invalid("Expected Scene input");
 const b=body as Record<string,unknown>;
 if(Object.keys(b).some(k=>!["expectedWorldVersion","key","displayName","descriptionText","canvasWidth","canvasHeight","baseAssetKey"].includes(k)))invalid("Unsupported Scene field");
 if(typeof b.expectedWorldVersion!=="number"||!Number.isSafeInteger(b.expectedWorldVersion)||b.expectedWorldVersion<1||b.expectedWorldVersion>=Number.MAX_SAFE_INTEGER)invalid("Invalid World version");
 if(typeof b.key!=="string"||!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(b.key))invalid("Invalid Scene key");
 if(typeof b.displayName!=="string"||b.displayName.trim().length>140)invalid("Invalid Scene name");
 if(b.descriptionText!==undefined&&(typeof b.descriptionText!=="string"||b.descriptionText.length>2000))invalid("Invalid Scene description");
 if(typeof b.canvasWidth!=="number"||typeof b.canvasHeight!=="number"||!Number.isInteger(b.canvasWidth)||!Number.isInteger(b.canvasHeight)||b.canvasWidth<320||b.canvasWidth>8192||b.canvasHeight<320||b.canvasHeight>8192)invalid("Invalid Scene canvas");
 if(typeof b.baseAssetKey!=="string"||!/^pinoria\/world\/uploads\/[0-9a-f]{64}\.png$/.test(b.baseAssetKey))invalid("Scene background must be governed PNG");
 return{expectedWorldVersion:b.expectedWorldVersion,key:b.key,displayName:b.displayName.trim(),descriptionText:typeof b.descriptionText==="string"?b.descriptionText.trim():"",canvasWidth:b.canvasWidth,canvasHeight:b.canvasHeight,baseAssetKey:b.baseAssetKey};
}

export async function dispatchHoWorldTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<{status:number;body:{data:unknown}}|null>{
 const method=request.method.toUpperCase(),match=method==="PATCH"?/^pinoria\/worlds\/([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(request.path):null;
 const media=method==="POST"&&request.path==="pinoria/worlds/media";
 const save=method==="PUT"?/^pinoria\/worlds\/scenes\/([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/save$/.exec(request.path):null;
 const createScene=method==="POST"?/^pinoria\/worlds\/([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/scenes$/.exec(request.path):null;
 const history=method==="GET"?/^pinoria\/worlds\/([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/history$/.exec(request.path):null;
 if(request.path!=="pinoria/worlds"&&!match&&!media&&!save&&!createScene&&!history)return null;
 if(principal.externalProvider!=="local_password")throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"HO World requires canonical local-password session",category:"forbidden",httpStatus:403});
 await access.authorizeFounderHo(principal);
 if(history){await access.authorize(principal,"pinoria.world.view",{});return {status:200,body:{data:await readHoWorldHistory(env.DB,parseCanonicalId<"pinoria_world">(history[1]!) )}};}
 if(media){await access.authorize(principal,"pinoria.world.manage",{});return {status:201,body:{data:await uploadHoWorldMedia(env.MEDIA,principal.userId,request.body,request.idempotencyKey)}};}
 if(save){await access.authorize(principal,"pinoria.world.manage",{});return {status:200,body:{data:await saveHoWorldScene(env.DB,env.MEDIA,context,save[1]!,request.body,request.idempotencyKey,async()=>{await access.authorize(principal,"pinoria.world.delete",{});})}};}
 const service=new PinoriaWorldService(env.DB);
 if(createScene){await access.authorize(principal,"pinoria.world.manage",{});const key=request.idempotencyKey?.trim();if(!key||key.length>200)invalid("Scene create idempotency key is required");const input=parseHoSceneCreate(request.body),id=parseCanonicalId<"pinoria_world">(createScene[1]!);const stored=await new R2MediaStorage(env.MEDIA).head(input.baseAssetKey);if(!stored||stored.mimeType!=="image/png"||stored.customMetadata.source!=="PNR-WORLD/V1"||!/^[0-9a-f]{64}$/.test(stored.customMetadata.contentSha256??""))invalid("Scene base must reference a validated World PNG");return {status:201,body:{data:await service.createScene(context,id,input,{keyHash:await hash(key),fingerprint:await hash(JSON.stringify([principal.userId,"HO_SCENE_CREATE",id,input])),actorUserId:principal.userId})}};}
 if(match){await access.authorize(principal,"pinoria.world.manage",{});const worldId=parseCanonicalId<"pinoria_world">(match[1]!);const body=request.body;let result;
 if(body&&typeof body==="object"&&!Array.isArray(body)&&Object.hasOwn(body,"status")){
  const b=body as Record<string,unknown>;
  if(Object.keys(b).sort().join(",")!=="expectedVersion,status"||b.status!=="ACTIVE"||typeof b.expectedVersion!=="number"||!Number.isSafeInteger(b.expectedVersion)||b.expectedVersion<1||b.expectedVersion>=Number.MAX_SAFE_INTEGER)invalid("Only exact World activation is supported");
  result=await service.activateWorld(context,worldId,b.expectedVersion,env.MEDIA);
 }else result=await service.updateWorld(context,worldId,parseHoWorldUpdate(body));const [projected]=await projectHoWorldAudit(env.DB,[result]);return {status:200,body:{data:projected}};}
 if(method==="GET"){await access.authorize(principal,"pinoria.world.view",{});const catalog=await service.catalog();return {status:200,body:{data:{worlds:await projectHoWorldAudit(env.DB,catalog.worlds)}}};}
 if(method!=="POST")return null;
 await access.authorize(principal,"pinoria.world.manage",{});
 const key=request.idempotencyKey?.trim();if(!key||key.length>200)invalid("World create idempotency key is required");
 const input=parseHoWorldCreate(request.body);
 const result=await service.createWorld(context,principal.userId,input,{keyHash:await hash(key),fingerprint:await hash(JSON.stringify([principal.userId,"HO_WORLD_CREATE",input]))});
 const [projected]=await projectHoWorldAudit(env.DB,[result]);return {status:201,body:{data:projected}};
}
