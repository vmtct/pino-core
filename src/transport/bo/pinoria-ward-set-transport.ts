import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {FounderPinoriaWardSetService,type WardSetStatus} from "../../modules/pinoria/application/founder-pinoria-ward-set-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";
import {R2MediaStorage} from "../../modules/media/infrastructure/r2/r2-media-storage";

type Result={status:number;body:{data:unknown}};
type Permission="pinoria.ward.set.view"|"pinoria.ward.set.manage"|"pinoria.ward.set.publish";

export async function dispatchPinoriaWardSetTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");if(!path.startsWith("pinoria/ward/sets")&&path!=="pinoria/ward/set-webm-assets")return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),service=new FounderPinoriaWardSetService(env.DB);
  if(path==="pinoria/ward/set-webm-assets"&&method==="GET"){
    await authorize(access,principal,"pinoria.ward.set.view");
    const listed=await env.MEDIA.list({prefix:"pinoria/ward/sets/",limit:100});
    return ok({assets:listed.objects.filter(object=>object.key.toLowerCase().endsWith(".webm")).map(object=>({objectKey:object.key,byteSize:object.size,uploadedAt:object.uploaded.toISOString()}))});
  }
  if(path==="pinoria/ward/set-webm-assets"&&method==="POST"){
    await authorize(access,principal,"pinoria.ward.set.manage");
    if(!(body.bytes instanceof ArrayBuffer)||body.bytes.byteLength<1||body.bytes.byteLength>25*1024*1024)invalid("WEBM file must be between 1 byte and 25 MB");
    if(string(body.mimeType)!=="video/webm")invalid("Ward Set media must be video/webm");
    const keyHash=await sha256(request.idempotencyKey??context.requestId),objectKey=`pinoria/ward/sets/uploads/${keyHash}.webm`;
    const stored=await new R2MediaStorage(env.MEDIA).put({objectKey,body:body.bytes,mimeType:"video/webm",customMetadata:{source:"PNR-WARD/F1-SET",fileName:string(body.fileName)}});
    return created({objectKey:stored.objectKey,byteSize:stored.byteSize,uploadedAt:stored.uploadedAt.toISOString()});
  }
  if(path==="pinoria/ward/sets"&&method==="GET"){await authorize(access,principal,"pinoria.ward.set.view");return ok(await service.catalog());}
  if(path==="pinoria/ward/sets"&&method==="POST"){await authorize(access,principal,"pinoria.ward.set.manage");return created(await service.createSet(context,{key:string(body.key),displayName:string(body.displayName)}));}
  const members=/^pinoria\/ward\/sets\/([0-9a-f-]{36})\/members$/.exec(path);
  if(members&&method==="PUT"){
    await authorize(access,principal,"pinoria.ward.set.manage");
    return ok(await service.replaceMembers(context,id<"pinoria_ward_set">(members[1]),integer(body.expectedVersion),{variantIds:idArray<"pinoria_wearable_variant">(body.variantIds)}));
  }
  const set=/^pinoria\/ward\/sets\/([0-9a-f-]{36})$/.exec(path);
  if(set&&method==="PATCH"){
    const status=statusValue(body.status);await authorize(access,principal,status==="DRAFT"?"pinoria.ward.set.manage":"pinoria.ward.set.publish");
    return ok(await service.updateSet(context,id<"pinoria_ward_set">(set[1]),integer(body.expectedVersion),{displayName:string(body.displayName),webmAssetKey:nullable(body.webmAssetKey),status}));
  }
  return null;
}

async function authorize(access:AccessService,principal:AccessPrincipal,permission:Permission){await access.authorizeSurfaceEntry(principal,"BO");await access.authorize(principal,permission,{});}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function string(value:unknown){if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function nullable(value:unknown){if(value===undefined||value===null||value==="")return null;return string(value);}
function integer(value:unknown){if(!Number.isSafeInteger(value)||Number(value)<1)invalid("Positive integer is required");return Number(value);}
function id<T extends string>(value:unknown):CanonicalId<T>{try{return parseCanonicalId<T>(string(value));}catch{invalid("Canonical ID is invalid");}}
function idArray<T extends string>(value:unknown):CanonicalId<T>[]{if(!Array.isArray(value))invalid("variantIds must be an array");return value.map(entry=>id<T>(entry));}
function statusValue(value:unknown):WardSetStatus{const result=string(value);if(!["DRAFT","ACTIVE","ARCHIVED"].includes(result))invalid("Ward set status is invalid");return result as WardSetStatus;}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");}
