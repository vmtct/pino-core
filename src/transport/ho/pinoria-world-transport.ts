/** PAP-2097: private HO definition read/create only. No BO dispatch or edit methods. */
import {projectHoWorldAudit} from "../../modules/pinoria/application/world-audit-projection";
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PinoriaWorldService,type PinoriaWorldType} from "../../modules/pinoria/application/pinoria-world-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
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
export async function dispatchHoWorldTransport(env:Env,context:RequestContext,access:AccessService,principal:AccessPrincipal,request:BoAccessRequest):Promise<{status:number;body:{data:unknown}}|null>{
 if(request.path!=="pinoria/worlds")return null;
 if(principal.externalProvider!=="local_password")throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"HO World requires canonical local-password session",category:"forbidden",httpStatus:403});
 await access.authorizeFounderHo(principal);
 const method=request.method.toUpperCase(),service=new PinoriaWorldService(env.DB);
 if(method==="GET"){await access.authorize(principal,"pinoria.world.view",{});const catalog=await service.catalog();return {status:200,body:{data:{worlds:await projectHoWorldAudit(env.DB,catalog.worlds)}}};}
 if(method!=="POST")return null;
 await access.authorize(principal,"pinoria.world.manage",{});
 const key=request.idempotencyKey?.trim();if(!key||key.length>200)invalid("World create idempotency key is required");
 const input=parseHoWorldCreate(request.body);
 const result=await service.createWorld(context,principal.userId,input,{keyHash:await hash(key),fingerprint:await hash(JSON.stringify([principal.userId,"HO_WORLD_CREATE",input]))});
 const [projected]=await projectHoWorldAudit(env.DB,[result]);return {status:201,body:{data:projected}};
}
