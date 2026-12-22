import type { RequestContext } from "../../../app/request-context";
import { createRequestContext } from "../../../app/request-context";
import type { AccessService } from "../../access-control/application/access-service";
import type { AccessPrincipal, AccessResourceContext } from "../../access-control/domain/types";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";

export type DisplayOrientation = "LANDSCAPE" | "PORTRAIT";
export type DisplayScopeType = "GLOBAL" | "CENTER";
export type DisplayStatus = "ACTIVE" | "INACTIVE" | "ARCHIVED";
export type DisplayDeviceStatus = "ACTIVE" | "INACTIVE" | "REVOKED";

type DisplayRow = {
  id: string; display_key: string; display_name: string; description: string | null;
  runtime_type: string; scope_type: DisplayScopeType; scope_id: string | null;
  orientation: DisplayOrientation; target_aspect_ratio: "16:9" | "9:16";
  definition_version: number; status: DisplayStatus; config_json: string; sort_order: number;
  created_at: string; updated_at: string; center_name?: string | null;
};

type DeviceRow = {
  id: string; device_key: string; display_name: string; center_id: string | null;
  status: DisplayDeviceStatus; default_display_id: string | null; last_seen_at: string | null;
  actual_orientation: DisplayOrientation | null; viewport_width: number | null; viewport_height: number | null;
  metadata_json: string; created_at: string; updated_at: string;
};

export class DisplayPlatformService {
  constructor(private readonly db: D1Database) {}

  private async ensureReception(centerId:CanonicalId<"center">) {
    const key="reception-pinoria-"+centerId;
    const find=()=>this.db.prepare(`
      SELECT * FROM display_definitions
      WHERE display_key=? OR (display_key='reception-pinoria' AND scope_id=?)
      LIMIT 1
    `).bind(key,centerId).first<DisplayRow>();
    let current=await find();
    if(!current){
      const now=new Date().toISOString();
      await this.db.prepare(`
        INSERT INTO display_definitions(
          id,display_key,display_name,description,runtime_type,scope_type,scope_id,
          orientation,target_aspect_ratio,definition_version,status,config_json,sort_order,created_at,updated_at
        ) VALUES(?, ?, 'Reception Pinoria',
          'Pinoria House presence, arrival, Ward and ritual presentation runtime.',
          'PINORIA_HOUSE','CENTER',?,'LANDSCAPE','16:9',1,'ACTIVE','{}',10,?,?)
        ON CONFLICT(display_key) DO NOTHING
      `).bind(createCanonicalId<"display_definition">(),key,centerId,now,now).run();
      current=await find();
    }
    if(!current || current.scope_id!==centerId) conflict("Invalid Reception Pinoria scope");
    this.checkReception(current);
  }

  private checkReception(row:DisplayRow) {
    if(row.display_key!=="reception-pinoria" && row.display_key!=="reception-pinoria-"+row.scope_id) return;
    if(row.runtime_type!=="PINORIA_HOUSE" || row.scope_type!=="CENTER" || !row.scope_id ||
       row.orientation!=="LANDSCAPE" || row.target_aspect_ratio!=="16:9" || row.definition_version!==1){
      conflict("Canonical Reception Pinoria definition drifted from code");
    }
  }

  async listAuthorized(access: AccessService, principal: AccessPrincipal, permission: "tv.view" | "tv.launch", requireBoSurface = false) {
    const centers=await this.db.prepare("SELECT id FROM centers WHERE status='active'").all<{id:string}>();
    for(const center of centers.results){
      const centerId=parseCanonicalId<"center">(center.id);
      if(await this.allowed(access,principal,permission,{centerId},requireBoSurface)) await this.ensureReception(centerId);
    }
    const rows=await this.db.prepare(`
      SELECT d.*,c.display_name center_name FROM display_definitions d
      LEFT JOIN centers c ON c.id=d.scope_id
      WHERE d.status='ACTIVE' ORDER BY d.sort_order,d.display_name,d.id
    `).all<DisplayRow>();
    const allowed=[];
    for (const row of rows.results) if (await this.allowed(access,principal,permission,resource(row),requireBoSurface)) allowed.push(projectDisplay(row));
    return allowed;
  }

  async listDevices(access: AccessService, principal: AccessPrincipal, requireBoSurface = false) {
    const rows=await this.db.prepare(`
      SELECT d.*, c.display_name center_name, v.display_name default_display_name
      FROM display_devices d
      LEFT JOIN centers c ON c.id=d.center_id
      LEFT JOIN display_definitions v ON v.id=d.default_display_id
      ORDER BY d.display_name,d.id
    `).all<DeviceRow & {center_name:string|null;default_display_name:string|null}>();
    const allowed=[];
    for (const row of rows.results) if (await this.allowed(access,principal,"tv.view",row.center_id?{centerId:parseCanonicalId<"center">(row.center_id)}:{},requireBoSurface)) {
      allowed.push({
        id:row.id,key:row.device_key,displayName:row.display_name,centerId:row.center_id,centerName:row.center_name,
        status:row.status,defaultDisplayId:row.default_display_id,defaultDisplayName:row.default_display_name,
        lastSeenAt:row.last_seen_at,actualOrientation:row.actual_orientation,viewportWidth:row.viewport_width,
        viewportHeight:row.viewport_height,metadata:jsonObject(row.metadata_json),createdAt:row.created_at,updatedAt:row.updated_at,
      });
    }
    return allowed;
  }

  async registerDevice(access: AccessService, principal: AccessPrincipal, input: {
    key:string; displayName:string; centerId?:string|null; defaultDisplayId?:string|null; metadata?:Record<string,unknown>;
  }, requireBoSurface = false, context: RequestContext = createRequestContext("development")) {
    const centerId=input.centerId?parseCanonicalId<"center">(input.centerId):null;
    const resourceContext=centerId?{centerId}:{};
    if(requireBoSurface) await access.authorizeSurface(principal,"BO",resourceContext);
    await access.authorize(principal,"tv.manage",resourceContext);
    if (centerId) await this.requireCenter(centerId);
    const defaultDisplayId=input.defaultDisplayId?parseCanonicalId<"display_definition">(input.defaultDisplayId):null;
    if(defaultDisplayId) await this.requireCompatibleDefault(defaultDisplayId,centerId);
    const id=createCanonicalId<"display_device">(),now=new Date().toISOString();
    const key=deviceKey(input.key),displayName=label(input.displayName);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"DISPLAY_DEVICE_REGISTERED","display_device",id,
      {deviceKey:key,centerId,defaultDisplayId}, {type:"user",id:principal.userId}, now,
    ));
    try {
      await this.db.batch([
        this.db.prepare(`
          INSERT INTO display_devices(
            id,device_key,display_name,center_id,status,default_display_id,last_seen_at,
            actual_orientation,viewport_width,viewport_height,metadata_json,created_at,updated_at
          ) VALUES(?,?,?,?,'ACTIVE',?,NULL,NULL,NULL,NULL,?,?,?)
        `).bind(id,key,displayName,centerId,defaultDisplayId,JSON.stringify(input.metadata??{}),now,now),
        audit,
      ]);
    } catch (cause) { throwConflict(cause,"Display device could not be registered"); }
    return {id};
  }

  async updateDevice(access: AccessService, principal: AccessPrincipal, deviceId: CanonicalId<"display_device">, input: {
    displayName?:string; status?:DisplayDeviceStatus; defaultDisplayId?:string|null;
  }, requireBoSurface = false, context: RequestContext = createRequestContext("development")) {
    const current=await this.device(deviceId);
    const resourceContext=current.center_id?{centerId:parseCanonicalId<"center">(current.center_id)}:{};
    if(requireBoSurface) await access.authorizeSurface(principal,"BO",resourceContext);
    await access.authorize(principal,"tv.manage",resourceContext);
    const displayName=input.displayName===undefined?current.display_name:label(input.displayName);
    const status=input.status===undefined?current.status:deviceStatus(input.status);
    const defaultDisplayId=input.defaultDisplayId===undefined?(current.default_display_id?parseCanonicalId<"display_definition">(current.default_display_id):null):(input.defaultDisplayId?parseCanonicalId<"display_definition">(input.defaultDisplayId):null);
    if(defaultDisplayId) await this.requireCompatibleDefault(defaultDisplayId,current.center_id?parseCanonicalId<"center">(current.center_id):null);
    const now=new Date().toISOString();
    const writes=[
      this.db.prepare(`UPDATE display_devices SET display_name=?,status=?,default_display_id=?,updated_at=? WHERE id=?`)
        .bind(displayName,status,defaultDisplayId,now,deviceId),
    ];
    if(status!=="ACTIVE") writes.push(
      this.db.prepare(`UPDATE display_runtime_sessions SET status='ENDED',ended_at=? WHERE device_id=? AND status='ACTIVE'`)
        .bind(now,deviceId),
    );
    writes.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(
      context,"DISPLAY_DEVICE_UPDATED","display_device",deviceId,
      {displayName,status,defaultDisplayId,priorStatus:current.status}, {type:"user",id:principal.userId}, now,
    )));
    await this.db.batch(writes);
    return {id:deviceId,status};
  }

  async launch(access: AccessService, principal: AccessPrincipal, displayId: CanonicalId<"display_definition">, deviceId?:CanonicalId<"display_device">|null, context: RequestContext = createRequestContext("development")) {
    const display=await this.display(displayId);
    if(display.status!=="ACTIVE") conflict("TV is not active");
    await access.authorize(principal,"tv.launch",resource(display));
    this.checkReception(display);
    if(deviceId){
      const device=await this.device(deviceId);
      if(device.status!=="ACTIVE") conflict("Display device is not active");
      if(display.scope_type==="CENTER" && device.center_id!==display.scope_id) conflict("Display device belongs to another Center");
      if(device.center_id) await access.authorize(principal,"tv.launch",{centerId:parseCanonicalId<"center">(device.center_id)});
    }
    const token=randomToken(),tokenHash=await sha256(token),id=createCanonicalId<"display_runtime_session">();
    const startedAt=new Date(),expiresAt=new Date(startedAt.getTime()+12*60*60*1000);
    await this.db.batch([
      this.db.prepare(`
        INSERT INTO display_runtime_sessions(
          id,display_id,device_id,launched_by_user_id,token_hash,effective_scope_type,effective_scope_id,
          status,started_at,expires_at,last_seen_at,ended_at,created_at
        ) VALUES(?,?,?,?,?,?,?,'ACTIVE',?,?,?,NULL,?)
      `).bind(id,display.id,deviceId??null,principal.userId,tokenHash,display.scope_type,display.scope_id,
        startedAt.toISOString(),expiresAt.toISOString(),startedAt.toISOString(),startedAt.toISOString()),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(
        context,"DISPLAY_RUNTIME_LAUNCHED","display_runtime_session",id,
        {displayId:display.id,deviceId:deviceId??null,scopeType:display.scope_type,scopeId:display.scope_id,expiresAt:expiresAt.toISOString()},
        {type:"user",id:principal.userId}, startedAt.toISOString(),
      )),
    ]);
    return {runtimeToken:token,session:{id,display:projectDisplay(display),deviceId:deviceId??null,startedAt:startedAt.toISOString(),expiresAt:expiresAt.toISOString()}};
  }

  /**
   * Read-only replay target resolution. Center and Display must match.
   * Ambiguous or expired sessions cannot receive a replay command.
   * No browser token is exposed to an operator.
   */
  async resolveUniqueActiveRuntimeTarget(centerId:CanonicalId<"center">,displayId:CanonicalId<"display_definition">){
    const nowTime=Date.now(),now=new Date(nowTime).toISOString();
    // A 12-hour unexpired session alone is not evidence a renderer is connected.
    // TV runtime refreshes context every 15 seconds; require a recent heartbeat.
    const freshSince=new Date(nowTime-30_000).toISOString();
    const result=await this.db.prepare(`
      SELECT s.id session_id,s.device_id
      FROM display_runtime_sessions s
      JOIN display_definitions d ON d.id=s.display_id
      LEFT JOIN display_devices dv ON dv.id=s.device_id
      WHERE s.display_id=? AND d.scope_type='CENTER' AND d.scope_id=?
        AND d.runtime_type='PINORIA_HOUSE' AND d.status='ACTIVE'
        AND s.effective_scope_type='CENTER' AND s.effective_scope_id=?
        AND s.status='ACTIVE' AND s.expires_at>? AND s.last_seen_at>=?
        AND (s.device_id IS NULL OR (dv.status='ACTIVE' AND dv.center_id=?))
      ORDER BY s.started_at DESC,s.id DESC LIMIT 2
    `).bind(displayId,centerId,centerId,now,freshSince,centerId).all<{session_id:string;device_id:string|null}>();
    if(result.results.length!==1) return null;
    return {sessionId:result.results[0]!.session_id,deviceId:result.results[0]!.device_id};
  }
  async runtimeContext(token:string, displayId:string, touch=true){
    const id=parseCanonicalId<"display_definition">(displayId),tokenHash=await sha256(requiredToken(token)),now=new Date().toISOString();
    const row=await this.db.prepare(`
      SELECT s.id session_id,s.device_id,s.status session_status,s.started_at,s.expires_at,s.last_seen_at,
             dv.status device_status,d.*
      FROM display_runtime_sessions s
      JOIN display_definitions d ON d.id=s.display_id
      LEFT JOIN display_devices dv ON dv.id=s.device_id
      WHERE s.display_id=? AND s.token_hash=? LIMIT 1
    `).bind(id,tokenHash).first<DisplayRow & {session_id:string;device_id:string|null;device_status:DisplayDeviceStatus|null;session_status:string;started_at:string;expires_at:string;last_seen_at:string}>();
    if(!row) forbidden("TV runtime session is invalid");
    if(row.session_status!=="ACTIVE" || row.status!=="ACTIVE") forbidden("TV runtime session is inactive");
    if(row.device_id && row.device_status!=="ACTIVE"){
      if(touch) await this.db.prepare(`UPDATE display_runtime_sessions SET status='ENDED',ended_at=? WHERE id=? AND status='ACTIVE'`).bind(now,row.session_id).run();
      forbidden("TV runtime device is inactive");
    }
    if(row.expires_at<=now){
      if(touch) await this.db.prepare(`UPDATE display_runtime_sessions SET status='EXPIRED',ended_at=? WHERE id=? AND status='ACTIVE'`).bind(now,row.session_id).run();
      forbidden("TV runtime session expired");
    }
    if(touch) await this.db.prepare(`UPDATE display_runtime_sessions SET last_seen_at=? WHERE id=?`).bind(now,row.session_id).run();
    return {sessionId:row.session_id,deviceId:row.device_id,startedAt:row.started_at,expiresAt:row.expires_at,display:projectDisplay(row)};
  }

  private async display(id:CanonicalId<"display_definition">){
    const row=await this.db.prepare(`SELECT * FROM display_definitions WHERE id=? LIMIT 1`).bind(id).first<DisplayRow>();
    if(!row) notFound("TV not found");
    return row;
  }
  private async device(id:CanonicalId<"display_device">){
    const row=await this.db.prepare(`SELECT * FROM display_devices WHERE id=? LIMIT 1`).bind(id).first<DeviceRow>();
    if(!row) notFound("Display device not found");
    return row;
  }
  private async requireCenter(centerId:CanonicalId<"center">){
    const row=await this.db.prepare(`SELECT 1 present FROM centers WHERE id=? AND status='active'`).bind(centerId).first();
    if(!row) notFound("Center not found");
  }
  private async requireCompatibleDefault(displayId:CanonicalId<"display_definition">,centerId:CanonicalId<"center">|null){
    const display=await this.display(displayId);
    if(display.status!=="ACTIVE") conflict("Default TV is inactive");
    if(display.scope_type==="CENTER" && display.scope_id!==centerId) conflict("Default TV belongs to another Center");
  }
  private async allowed(access:AccessService,principal:AccessPrincipal,permission:"tv.view"|"tv.launch",ctx:AccessResourceContext,requireBoSurface=false){
    try{if(requireBoSurface)await access.authorizeSurface(principal,"BO",ctx);await access.authorize(principal,permission,ctx);return true;}
    catch(error){if(error instanceof DomainError && error.httpStatus===403)return false;throw error;}
  }
}

function projectDisplay(row:DisplayRow){
  return {
    id:row.id,key:row.display_key,displayName:row.display_name,description:row.description,runtimeType:row.runtime_type,
    scopeType:row.scope_type,scopeId:row.scope_id,orientation:row.orientation,targetAspectRatio:row.target_aspect_ratio,
    definitionVersion:row.definition_version,status:row.status,config:jsonObject(row.config_json),sortOrder:row.sort_order,
    centerName:row.center_name??null,
  };
}
function resource(row:DisplayRow):AccessResourceContext{
  return row.scope_type==="CENTER"&&row.scope_id?{centerId:parseCanonicalId<"center">(row.scope_id)}:{};
}
function jsonObject(value:string):Record<string,unknown>{
  try{
    const parsed=JSON.parse(value) as unknown;
    return parsed!==null&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed as Record<string,unknown>:{};
  }catch{return {};}
}
function deviceKey(value:string){const v=value.trim().toLowerCase();if(!/^[a-z0-9][a-z0-9-]{1,94}[a-z0-9]$/.test(v))invalid("Device key is invalid");return v;}
function label(value:string){const v=value.trim();if(!v||v.length>160)invalid("Display name is invalid");return v;}
function deviceStatus(value:string):DisplayDeviceStatus{if(value!=="ACTIVE"&&value!=="INACTIVE"&&value!=="REVOKED")invalid("Display device status is invalid");return value;}
function requiredToken(value:string){const token=value.trim();if(token.length<32)forbidden("TV runtime session is invalid");return token;}
function randomToken(){const bytes=crypto.getRandomValues(new Uint8Array(32));return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");}
async function sha256(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function forbidden(message:string):never{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message,category:"forbidden",httpStatus:403});}
function throwConflict(cause:unknown,message:string):never{if(cause instanceof DomainError)throw cause;throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409,cause});}
