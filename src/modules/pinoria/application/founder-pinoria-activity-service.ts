import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

export type PinoriaActivityHandlerKey="WISH_DRAW"|"EGG_HATCH"|"COMPANION_RITUAL";
export type PinoriaActivityStatus="DRAFT"|"SCHEDULED"|"ACTIVE"|"RETIRED";
export interface PinoriaActivityDraftInput{
  key:string;handlerKey:PinoriaActivityHandlerKey;staffName:string;learnerName:string;
  iconAssetKey:string|null;centerId:CanonicalId<"center">|null;presentationProfileKey:string;
  config:Record<string,unknown>;startsAt:string;endsAt:string;
}
interface ActivityRow{
  id:string;activity_key:string;handler_key:PinoriaActivityHandlerKey;staff_name:string;learner_name:string;
  icon_asset_key:string|null;center_id:string|null;presentation_profile_key:string;config_json:string;
  status:PinoriaActivityStatus;starts_at:string;ends_at:string;definition_snapshot_json:string|null;
  definition_hash:string|null;created_at:string;updated_at:string;version:number;
}
export interface PinoriaActivitySnapshot{
  schemaVersion:1;activity:{key:string;handlerKey:PinoriaActivityHandlerKey;staffName:string;learnerName:string;
    iconAssetKey:string|null;centerId:string|null;presentationProfileKey:string;startsAt:string;endsAt:string};
  config:{familyKey?:string;speciesId?:string};
}
export class FounderPinoriaActivityService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async listCenters(){const rows=(await this.db.prepare(`SELECT id,center_key,display_name,time_zone,status FROM centers WHERE status='active' ORDER BY display_name,id`).all<{id:string;center_key:string;display_name:string;time_zone:string;status:string}>()).results;return rows.map(row=>({id:parseCanonicalId<"center">(row.id),key:row.center_key,displayName:row.display_name,timeZone:row.time_zone,status:row.status}));}
  async list(){const rows=(await this.db.prepare(`${selectSql()} ORDER BY created_at DESC,id DESC`).all<ActivityRow>()).results;return rows.map(projectRow);}
  async get(id:CanonicalId<"pinoria_activity_definition">){const row=await this.row(id);if(!row)notFound();return projectRow(row);}
  async createDraft(context:RequestContext,input:PinoriaActivityDraftInput){
    validateInput(input);const id=createCanonicalId<"pinoria_activity_definition">(),at=this.clock().toISOString();
    try{await this.db.batch([
      this.db.prepare(`INSERT INTO pinoria_activity_definitions(id,activity_key,handler_key,staff_name,learner_name,icon_asset_key,center_id,presentation_profile_key,config_json,status,starts_at,ends_at,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,'DRAFT',?,?,?,?,1)`).bind(id,input.key,input.handlerKey,input.staffName,input.learnerName,input.iconAssetKey,input.centerId,input.presentationProfileKey,JSON.stringify(input.config),input.startsAt,input.endsAt,at,at),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_ACTIVITY_DRAFT_CREATED","pinoria_activity_definition",id,{activityKey:input.key,handlerKey:input.handlerKey,centerId:input.centerId},undefined,at)),
    ]);}catch(error){mapActivityWriteError(error);}
    return this.get(id);
  }
  async updateDraft(context:RequestContext,id:CanonicalId<"pinoria_activity_definition">,expectedVersion:number,input:PinoriaActivityDraftInput){
    validateInput(input);const row=await this.requireVersion(id,expectedVersion,"DRAFT"),at=this.clock().toISOString();
    const guard=this.guard(id,"EDIT",expectedVersion,null,at);
    const update=this.db.prepare(`UPDATE pinoria_activity_definitions SET activity_key=?,handler_key=?,staff_name=?,learner_name=?,icon_asset_key=?,center_id=?,presentation_profile_key=?,config_json=?,starts_at=?,ends_at=?,updated_at=?,version=version+1 WHERE id=? AND status='DRAFT' AND version=?`).bind(input.key,input.handlerKey,input.staffName,input.learnerName,input.iconAssetKey,input.centerId,input.presentationProfileKey,JSON.stringify(input.config),input.startsAt,input.endsAt,at,id,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_ACTIVITY_DRAFT_EDITED","pinoria_activity_definition",id,{expectedVersion,nextVersion:expectedVersion+1,previousKey:row.activity_key},undefined,at));
    try{await this.db.batch([guard,update,audit]);}catch(error){mapActivityWriteError(error);}
    return this.get(id);
  }
  async validateDraft(id:CanonicalId<"pinoria_activity_definition">){
    const row=await this.row(id);if(!row)notFound();if(row.status!=="DRAFT")invalidState("Only DRAFT activities can be validated");
    try{const snapshot=await this.snapshot(row);return{valid:true,definitionHash:await hashPinoriaActivitySnapshot(snapshot),snapshot,issues:[] as string[]};}
    catch(error){if(error instanceof DomainError)return{valid:false,definitionHash:null,snapshot:null,issues:[error.message]};throw error;}
  }
  async schedule(context:RequestContext,id:CanonicalId<"pinoria_activity_definition">,expectedVersion:number){
    const row=await this.requireVersion(id,expectedVersion,"DRAFT");if(Date.parse(row.ends_at)<=this.clock().getTime())invalidState("Cannot schedule an activity whose window has ended");
    const snapshot=await this.snapshot(row),hash=await hashPinoriaActivitySnapshot(snapshot),at=this.clock().toISOString();
    const guard=this.guard(id,"SCHEDULE",expectedVersion,hash,at);
    const update=this.db.prepare(`UPDATE pinoria_activity_definitions SET status='SCHEDULED',definition_snapshot_json=?,definition_hash=?,updated_at=?,version=version+1 WHERE id=? AND status='DRAFT' AND version=?`).bind(JSON.stringify(snapshot),hash,at,id,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_ACTIVITY_SCHEDULED","pinoria_activity_definition",id,{definitionHash:hash},undefined,at));
    try{await this.db.batch([guard,update,audit]);}catch(error){mapActivityWriteError(error);}return this.get(id);
  }
  async activate(context:RequestContext,id:CanonicalId<"pinoria_activity_definition">,expectedVersion:number){
    const row=await this.requireVersion(id,expectedVersion,"SCHEDULED"),now=this.clock();
    if(now.getTime()<Date.parse(row.starts_at)||now.getTime()>=Date.parse(row.ends_at))invalidState("Activity can activate only inside its scheduled window");
    return this.lifecycle(context,row,"ACTIVE",expectedVersion,"PINORIA_ACTIVITY_ACTIVATED");
  }
  async retire(context:RequestContext,id:CanonicalId<"pinoria_activity_definition">,expectedVersion:number){
    const row=await this.row(id);if(!row)notFound();if(row.version!==expectedVersion)stale();if(row.status!=="SCHEDULED"&&row.status!=="ACTIVE")invalidState("Only SCHEDULED or ACTIVE activities can retire");
    return this.lifecycle(context,row,"RETIRED",expectedVersion,"PINORIA_ACTIVITY_RETIRED");
  }
  private async lifecycle(context:RequestContext,row:ActivityRow,status:"ACTIVE"|"RETIRED",expectedVersion:number,action:string){
    const at=this.clock().toISOString(),id=parseCanonicalId<"pinoria_activity_definition">(row.id),hash=row.definition_hash;if(!hash)invalidState("Published activity snapshot is missing");
    const lifecycleAction=status==="ACTIVE"?"ACTIVATE":"RETIRE",guard=this.guard(id,lifecycleAction,expectedVersion,hash,at);
    const update=this.db.prepare(`UPDATE pinoria_activity_definitions SET status=?,updated_at=?,version=version+1 WHERE id=? AND status=? AND version=?`).bind(status,at,id,row.status,expectedVersion);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,"pinoria_activity_definition",id,{definitionHash:hash},undefined,at));
    try{await this.db.batch([guard,update,audit]);}catch(error){mapActivityWriteError(error);}return this.get(id);
  }
  private guard(id:CanonicalId<"pinoria_activity_definition">,action:"EDIT"|"SCHEDULE"|"ACTIVATE"|"RETIRE",version:number,hash:string|null,at:string){return this.db.prepare(`INSERT INTO pinoria_activity_lifecycle_events(id,activity_id,action,expected_version,definition_hash,created_at) VALUES(?,?,?,?,?,?)`).bind(createCanonicalId<"pinoria_activity_lifecycle_event">(),id,action,version,hash,at);}
  private async snapshot(row:ActivityRow):Promise<PinoriaActivitySnapshot>{
    if(row.center_id){const center=await this.db.prepare(`SELECT id FROM centers WHERE id=? AND status='active'`).bind(row.center_id).first<{id:string}>();if(!center)invalidState("Activity Center is unavailable");}
    const config=normalizeConfig(row.handler_key,JSON.parse(row.config_json) as unknown);
    if(row.handler_key!=="WISH_DRAW"){
      const species=await this.db.prepare(`SELECT id FROM pinoria_companion_species WHERE id=? AND status='ACTIVE'`).bind(config.speciesId).first<{id:string}>();
      if(!species)invalidState("Companion activity species must be ACTIVE");
    }
    return{schemaVersion:1,activity:{key:row.activity_key,handlerKey:row.handler_key,staffName:row.staff_name,learnerName:row.learner_name,iconAssetKey:row.icon_asset_key,centerId:row.center_id,presentationProfileKey:row.presentation_profile_key,startsAt:row.starts_at,endsAt:row.ends_at},config};
  }
  private row(id:CanonicalId<"pinoria_activity_definition">){return this.db.prepare(selectSql()+` WHERE id=?`).bind(id).first<ActivityRow>();}
  private async requireVersion(id:CanonicalId<"pinoria_activity_definition">,version:number,status:PinoriaActivityStatus){const row=await this.row(id);if(!row)notFound();if(row.version!==version)stale();if(row.status!==status)invalidState(`Activity must be ${status}`);return row;}
}

export function parsePinoriaActivitySnapshot(value:string):PinoriaActivitySnapshot{
  let raw:unknown;try{raw=JSON.parse(value);}catch{snapshotInvalid();}
  if(!raw||typeof raw!=="object"||Array.isArray(raw))snapshotInvalid();const valueObject=raw as Partial<PinoriaActivitySnapshot>;
  if(valueObject.schemaVersion!==1||!valueObject.activity||!valueObject.config)snapshotInvalid();
  return{schemaVersion:1,activity:{...valueObject.activity,handlerKey:handlerKey(valueObject.activity.handlerKey)},config:normalizeConfig(valueObject.activity.handlerKey,valueObject.config)};
}
function projectRow(row:ActivityRow){return{id:parseCanonicalId<"pinoria_activity_definition">(row.id),key:row.activity_key,handlerKey:row.handler_key,staffName:row.staff_name,learnerName:row.learner_name,iconAssetKey:row.icon_asset_key,centerId:row.center_id?parseCanonicalId<"center">(row.center_id):null,presentationProfileKey:row.presentation_profile_key,config:normalizeConfig(row.handler_key,JSON.parse(row.config_json) as unknown),status:row.status,startsAt:row.starts_at,endsAt:row.ends_at,definitionHash:row.definition_hash,snapshot:row.definition_snapshot_json?parsePinoriaActivitySnapshot(row.definition_snapshot_json):null,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at};}
function validateInput(input:PinoriaActivityDraftInput){handlerKey(input.handlerKey);required(input.key,"Activity key");required(input.staffName,"Staff name");required(input.learnerName,"Learner name");required(input.presentationProfileKey,"Presentation profile");if(Date.parse(input.startsAt)>=Date.parse(input.endsAt))invalid("Activity window is invalid");normalizeConfig(input.handlerKey,input.config);}
function normalizeConfig(handler:PinoriaActivityHandlerKey,value:unknown):{familyKey?:string;speciesId?:string}{
  if(!value||typeof value!=="object"||Array.isArray(value))invalid("Activity config is invalid");const record=value as Record<string,unknown>;
  if(handler==="WISH_DRAW"){const familyKey=record.familyKey;if(typeof familyKey!=="string"||!familyKey.trim()||familyKey.trim().length>120)invalid("Wish activity familyKey is invalid");return{familyKey:familyKey.trim()};}
  const speciesId=record.speciesId;if(typeof speciesId!=="string")invalid("Companion activity speciesId is invalid");parseCanonicalId<"pinoria_companion_species">(speciesId);return{speciesId};
}
function handlerKey(value:unknown):PinoriaActivityHandlerKey{if(value!=="WISH_DRAW"&&value!=="EGG_HATCH"&&value!=="COMPANION_RITUAL")invalid("Unsupported Pinoria activity handler");return value;}
function required(value:string,label:string){if(!value.trim())invalid(`${label} is required`);}
function selectSql(){return`SELECT id,activity_key,handler_key,staff_name,learner_name,icon_asset_key,center_id,presentation_profile_key,config_json,status,starts_at,ends_at,definition_snapshot_json,definition_hash,created_at,updated_at,version FROM pinoria_activity_definitions`;}
export async function hashPinoriaActivitySnapshot(snapshot:PinoriaActivitySnapshot){const bytes=new TextEncoder().encode(JSON.stringify(snapshot)),digest=await crypto.subtle.digest("SHA-256",bytes);return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function invalidState(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.Conflict,message:"Pinoria activity version conflict",category:"conflict",httpStatus:409});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"Pinoria activity not found",category:"not_found",httpStatus:404});}
function mapActivityWriteError(error:unknown):never{const text=String(error);if(text.includes("PINORIA_ACTIVITY_STALE_OR_INVALID_STATE"))stale();if(text.includes("UNIQUE constraint failed"))invalid("Pinoria activity key already exists");if(text.includes("FOREIGN KEY constraint failed"))invalid("Pinoria activity reference is invalid");throw error;}
function snapshotInvalid():never{throw new DomainError({code:ErrorCode.Conflict,message:"Pinoria activity snapshot is invalid",category:"conflict",httpStatus:409});}
