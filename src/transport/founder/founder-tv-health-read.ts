/** PAP-1416 · PNR-TV (PAP-650): read-only Founder HO TV inventory and health.
 * Unlike the TOS/BO list adapter, these queries must never auto-create a Display.
 */
import {createRequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {projectFreshTvRuntimeObservation} from "../../modules/display/domain/tv-runtime-observation";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {FounderRequest,FounderResponse} from "./founder-transport";

type Access=Pick<AccessService,"authorizeFounderHo"|"authorize">;
type Center=CanonicalId<"center">;
const fail=(message:string):never=>{throw new DomainError({
  code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400,
});};
function bodyOf(value:unknown):Record<string,unknown>{
  if(value===undefined)return {};
  if(!value||typeof value!=="object"||Array.isArray(value))return fail("TV health filters must be an object");
  return value as Record<string,unknown>;
}
async function canView(access:Access,principal:AccessPrincipal,centerId:string|null):Promise<boolean>{
  const ctx=centerId?{centerId:parseCanonicalId<"center">(centerId)}:{};
  try{await access.authorize(principal,"tv.view",ctx);return true;}
  catch(error){if(error instanceof DomainError&&error.httpStatus===403)return false;throw error;}
}
type Display={
  id:string;display_key:string;display_name:string;description:string|null;
  runtime_type:string;scope_type:"GLOBAL"|"CENTER";scope_id:string|null;
  orientation:string;target_aspect_ratio:string;definition_version:number;status:string;center_name:string|null;
};
type Device={
  id:string;device_key:string;display_name:string;center_id:string|null;status:string;
  default_display_id:string|null;last_seen_at:string|null;actual_orientation:string|null;
  viewport_width:number|null;viewport_height:number|null;center_name:string|null;default_display_name:string|null;
};
type Health={
  sessionId:string;deviceId:string;displayId:string;lastSeenAt:string;expiresAt:string;
  definitionVersion:number;runtimeType:string;observationBuildDigest:string|null;
  observationConfigSource:"PUBLISHED"|"FALLBACK"|null;observationRevision:number|null;
  observationAssetStatus:"READY"|"DEGRADED"|"UNKNOWN"|null;observedAt:string|null;
};

export async function dispatchFounderTvHealthRead(
  env:Env,request:FounderRequest,principal:AccessPrincipal,access:Access,
  db:D1Database=env.DB,
):Promise<FounderResponse|null>{
  const match=/^pinoria\/tv-health\/(displays|devices|operator-health)$/.exec(request.path);
  if(!match)return null;
  await access.authorizeFounderHo(principal);
  if(request.method.toUpperCase()!=="GET")throw new DomainError({
    code:ErrorCode.MethodNotAllowed,message:"HO TV health is read only",
    category:"validation",httpStatus:405,
  });
  const action=match[1]!,query=bodyOf(request.body);
  const keys=Object.keys(query);
  if(action!=="operator-health"&&keys.length)return fail("TV directory does not accept filters");
  if(action==="operator-health"&&(keys.length!==1||keys[0]!=="centerId"))return fail("centerId required");
  const requestId=createRequestContext(env.APP_ENV).requestId;
  if(action==="displays"){
    const records=await db.prepare(`SELECT d.id,d.display_key,d.display_name,d.description,
      d.runtime_type,d.scope_type,d.scope_id,d.orientation,d.target_aspect_ratio,
      d.definition_version,d.status,c.display_name center_name
      FROM display_definitions d LEFT JOIN centers c ON c.id=d.scope_id
      WHERE d.status='ACTIVE' ORDER BY d.display_name,d.id`).all<Display>();
    const data=[];
    for(const row of records.results){
      if(!await canView(access,principal,row.scope_type==="CENTER"?row.scope_id:null))continue;
      data.push({id:row.id,key:row.display_key,displayName:row.display_name,
        description:row.description,runtimeType:row.runtime_type,scopeType:row.scope_type,
        scopeId:row.scope_id,centerName:row.center_name,orientation:row.orientation,
        targetAspectRatio:row.target_aspect_ratio,definitionVersion:row.definition_version,status:row.status});
    }
    return {status:200,body:{data},requestId};
  }
  if(action==="devices"){
    const records=await db.prepare(`SELECT d.id,d.device_key,d.display_name,d.center_id,d.status,
      d.default_display_id,d.last_seen_at,d.actual_orientation,d.viewport_width,d.viewport_height,
      c.display_name center_name,v.display_name default_display_name
      FROM display_devices d LEFT JOIN centers c ON c.id=d.center_id
      LEFT JOIN display_definitions v ON v.id=d.default_display_id
      ORDER BY d.display_name,d.id`).all<Device>();
    const data=[];
    for(const row of records.results){
      if(!await canView(access,principal,row.center_id))continue;
      data.push({id:row.id,key:row.device_key,displayName:row.display_name,centerId:row.center_id,
        centerName:row.center_name,status:row.status,defaultDisplayId:row.default_display_id,
        defaultDisplayName:row.default_display_name,lastSeenAt:row.last_seen_at,
        actualOrientation:row.actual_orientation,viewportWidth:row.viewport_width,viewportHeight:row.viewport_height});
    }
    return {status:200,body:{data},requestId};
  }
  if(typeof query.centerId!=="string")return fail("centerId invalid");
  let centerId:Center;
  try{centerId=parseCanonicalId<"center">(query.centerId);}catch{return fail("centerId invalid");}
  await access.authorize(principal,"tv.view",{centerId});
  const now=new Date(),nowIso=now.toISOString();
  const liveSince=new Date(now.getTime()-30_000).toISOString();
  const records=await db.prepare(`SELECT s.id sessionId,s.device_id deviceId,s.display_id displayId,
    s.last_seen_at lastSeenAt,s.expires_at expiresAt,d.definition_version definitionVersion,
    d.runtime_type runtimeType,obs.build_digest observationBuildDigest,
    obs.config_source observationConfigSource,obs.applied_config_revision observationRevision,
    obs.asset_status observationAssetStatus,obs.received_at observedAt
    FROM display_runtime_sessions s
    JOIN display_definitions d ON d.id=s.display_id
    JOIN display_devices dv ON dv.id=s.device_id
    LEFT JOIN pinoria_tv_runtime_observations obs ON obs.session_id=s.id
      AND obs.center_id=s.effective_scope_id AND obs.display_id=s.display_id
      AND obs.device_id=s.device_id
    WHERE s.effective_scope_type='CENTER' AND s.effective_scope_id=?
      AND d.scope_type='CENTER' AND d.scope_id=? AND d.runtime_type='PINORIA_HOUSE'
      AND s.status='ACTIVE' AND s.expires_at>? AND dv.status='ACTIVE' AND dv.center_id=?
    ORDER BY s.last_seen_at DESC,s.id DESC LIMIT 20`)
    .bind(centerId,centerId,nowIso,centerId).all<Health>();
  const deviceSessions=records.results.map(row=>{
    const report=row.observedAt&&row.observationBuildDigest&&row.observationConfigSource&&
      row.observationRevision!==null&&row.observationAssetStatus
      ?{version:row.observationConfigSource==="FALLBACK"?2:1,
        sessionId:row.sessionId,displayId:row.displayId,deviceId:row.deviceId,
        buildDigest:row.observationBuildDigest,appliedConfigRevision:row.observationRevision,
        assetStatus:row.observationAssetStatus,
        ...(row.observationConfigSource==="FALLBACK"?{configSource:"FALLBACK"}:{})}:null;
    const projected=report&&row.observedAt?projectFreshTvRuntimeObservation(
      report,{sessionId:row.sessionId,displayId:row.displayId,deviceId:row.deviceId},
      row.observedAt,row.expiresAt,now.getTime(),
    ):null;
    return {sessionId:row.sessionId,deviceId:row.deviceId,displayId:row.displayId,
      lastSeenAt:row.lastSeenAt,expiresAt:row.expiresAt,definitionVersion:row.definitionVersion,
      runtimeType:row.runtimeType,heartbeatFresh:row.lastSeenAt>=liveSince&&row.lastSeenAt<=nowIso,
      rendererAcknowledged:false,observationStatus:projected?"FRESH":row.observedAt?"STALE":"NONE",
      latestObservation:projected?{...projected,observedAt:row.observedAt,fresh:true}:null};
  });
  return {status:200,body:{data:{centerId,deviceSessions}},requestId};
}
