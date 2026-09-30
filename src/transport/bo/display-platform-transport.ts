import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DisplayPlatformService } from "../../modules/display/application/display-platform-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result={status:number;body:unknown};

export async function dispatchDisplayPlatformTransport(
  env:Env, context:RequestContext, access:AccessService, principal:AccessPrincipal, request:BoAccessRequest,
):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,""),method=request.method.toUpperCase(),service=new DisplayPlatformService(env.DB);
  if(method==="GET"&&path==="tv/displays") return {status:200,body:{data:await service.listAuthorized(access,principal,"tv.view",true)}};
  if(method==="GET"&&path==="tv/devices") return {status:200,body:{data:await service.listDevices(access,principal,true)}};
  if(method==="POST"&&path==="tv/devices"){
    const body=objectBody(request.body),metadata=objectOptional(body.metadata);
    return {status:201,body:{data:await service.registerDevice(access,principal,{
      key:string(body.key),displayName:string(body.displayName),
      centerId:nullableString(body.centerId),defaultDisplayId:nullableString(body.defaultDisplayId),
      ...(metadata===undefined?{}:{metadata}),
    },true,context)}};
  }
  const update=/^tv\/devices\/([0-9a-f-]{36})\/update$/.exec(path);
  if(method==="POST"&&update){
    const body=objectBody(request.body);
    return {status:200,body:{data:await service.updateDevice(access,principal,parseCanonicalId<"display_device">(update[1]!),{
      ...(body.displayName===undefined?{}:{displayName:string(body.displayName)}),
      ...(body.status===undefined?{}:{status:string(body.status) as "ACTIVE"|"INACTIVE"|"REVOKED"}),
      ...(body.defaultDisplayId===undefined?{}:{defaultDisplayId:nullableString(body.defaultDisplayId)}),
    },true,context)}};
  }
  return null;
}
function objectBody(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function objectOptional(value:unknown):Record<string,unknown>|undefined{if(value===undefined)return undefined;if(!value||typeof value!=="object"||Array.isArray(value))invalid("metadata must be an object");return value as Record<string,unknown>;}
function string(value:unknown):string{if(typeof value!=="string"||!value.trim())invalid("Required string is missing");return value.trim();}
function nullableString(value:unknown):string|null{if(value===undefined||value===null||value==="")return null;return string(value);}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
