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
  if(method==="GET"&&path==="tv/operator-health"){
    // PAP-1252: BO-owned read; never proxy TOS-only presentation permission.
    // No runtime tokens, actor names, or renderer acknowledgements.
    const centerId=parseCanonicalId<"center">(string(request.resource?.centerId));
    await access.authorizeSurface(principal,"BO",{centerId});
    await access.authorize(principal,"tv.view",{centerId});
    const now=new Date(), nowIso=now.toISOString();
    const liveSince=new Date(now.getTime()-30_000).toISOString();
    const sessions=await env.DB.prepare(`
      SELECT s.id sessionId,s.device_id deviceId,s.display_id displayId,
        s.last_seen_at lastSeenAt,s.expires_at expiresAt,
        d.definition_version definitionVersion,d.runtime_type runtimeType
      FROM display_runtime_sessions s
      JOIN display_definitions d ON d.id=s.display_id
      JOIN display_devices dv ON dv.id=s.device_id
      WHERE s.effective_scope_type='CENTER' AND s.effective_scope_id=?
        AND d.scope_type='CENTER' AND d.scope_id=? AND d.runtime_type='PINORIA_HOUSE'
        AND s.status='ACTIVE' AND s.expires_at>? AND dv.status='ACTIVE' AND dv.center_id=?
      ORDER BY s.last_seen_at DESC,s.id DESC LIMIT 20
    `).bind(centerId,centerId,nowIso,centerId).all<{
      sessionId:string;deviceId:string;displayId:string;lastSeenAt:string;
      expiresAt:string;definitionVersion:number;runtimeType:string;
    }>();
    return {status:200,body:{data:{centerId,deviceSessions:sessions.results.map(row=>({
      ...row,heartbeatFresh:row.lastSeenAt>=liveSince&&row.lastSeenAt<=nowIso,
      rendererAcknowledged:false,
    }))}}};
  }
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
