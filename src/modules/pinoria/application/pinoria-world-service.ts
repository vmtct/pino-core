import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { PinoriaWardrobeService } from "./pinoria-wardrobe-service";
import {R2MediaStorage} from "../../media/infrastructure/r2/r2-media-storage";

export type PinoriaWorldStatus = "DRAFT" | "ACTIVE" | "ARCHIVED";
export type PinoriaWorldType = "CORE" | "SUMMER" | "SPECIAL" | "OTHER";
export type PinoriaWorldInstanceStatus = "INACTIVE" | "LIVE" | "REVOKED";
export type PinoriaWorldLayerKind = "MEDIA" | "CHARACTER";
export type PinoriaWorldMediaType = "PNG" | "WEBM" | "GIF";

type WorldRow = { id:string; key:string; displayName:string; descriptionText:string; worldType:PinoriaWorldType; thumbnailAssetKey:string|null; metadataJson:string; status:PinoriaWorldStatus; version:number };
type SceneRow = { id:string; worldId:string; key:string; displayName:string; descriptionText:string; sortOrder:number; status:"ACTIVE"|"DISABLED"; canvasWidth:number; canvasHeight:number; baseAssetKey:string; metadataJson:string; version:number };
type LayerRow = { id:string; sceneId:string; key:string; displayName:string; layerKind:PinoriaWorldLayerKind; mediaType:PinoriaWorldMediaType|null; assetKey:string|null; posterAssetKey:string|null; positionX:number; positionY:number; scale:number; zIndex:number; anchor:"CENTER"|"BOTTOM_CENTER"; enabled:number; metadataJson:string; version:number };
type InstanceRow = { id:string; studentProfileId:string; worldId:string; displayLabel:string; status:PinoriaWorldInstanceStatus; metadataJson:string; grantedAt:string; revokedAt:string|null; version:number };
type StudentRow = { id:string; displayName:string; status:string; instanceCount:number; liveInstanceId:string|null };
type SceneStateRow = { worldInstanceId:string; sceneId:string; accessible:number };
type UnlockRow = { worldInstanceId:string; layerId:string };
type CharacterRow = { characterId:string|null; configJson:string|null };
type WardVariantRow = { slot:string; variantId:string; renderMode:"LAYER"|"STANDALONE"|"WEBM"; assetKey:string|null; posterAssetKey:string|null; renderMetadataJson:string };

export interface CreateWorldInput { key:string; displayName:string; descriptionText?:string; worldType:PinoriaWorldType; thumbnailAssetKey?:string|null; metadata?:Record<string,unknown>; }
export interface UpdateWorldInput { expectedVersion:number; displayName?:string|undefined; descriptionText?:string|undefined; worldType?:PinoriaWorldType|undefined; thumbnailAssetKey?:string|null|undefined; metadata?:Record<string,unknown>|undefined; status?:PinoriaWorldStatus|undefined; }
export interface CreateSceneInput { expectedWorldVersion:number; key:string; displayName?:string|undefined; descriptionText?:string; sortOrder?:number|undefined; canvasWidth:number; canvasHeight:number; baseAssetKey:string; metadata?:Record<string,unknown>; character?:{ positionX?:number|undefined; positionY?:number|undefined; scale?:number|undefined; zIndex?:number|undefined }|undefined; }
export interface UpdateSceneInput { expectedVersion:number; displayName?:string|undefined; descriptionText?:string|undefined; sortOrder?:number|undefined; status?:"ACTIVE"|"DISABLED"|undefined; canvasWidth?:number|undefined; canvasHeight?:number|undefined; baseAssetKey?:string|undefined; metadata?:Record<string,unknown>|undefined; }
export interface CreateLayerInput { expectedSceneVersion:number; key:string; displayName:string; mediaType:PinoriaWorldMediaType; assetKey:string; posterAssetKey?:string|null|undefined; positionX?:number|undefined; positionY?:number|undefined; scale?:number|undefined; zIndex?:number|undefined; enabled?:boolean|undefined; metadata?:Record<string,unknown>|undefined; }
export interface UpdateLayerInput { expectedVersion:number; displayName?:string|undefined; mediaType?:PinoriaWorldMediaType|undefined; assetKey?:string|undefined; posterAssetKey?:string|null|undefined; positionX:number; positionY:number; scale:number; zIndex:number; enabled?:boolean|undefined; metadata?:Record<string,unknown>|undefined; }

export class PinoriaWorldService {
  constructor(private readonly db:D1Database, private readonly clock:()=>Date=()=>new Date()) {}

  async catalog() {
    const [worlds,scenes,layers]=await Promise.all([this.worldRows(),this.sceneRows(),this.layerRows()]);
    return { worlds: worlds.map(world=>projectWorld(world,scenes,layers)) };
  }

  async createWorld(context:RequestContext, actorUserId:CanonicalId<"access_user">, input:CreateWorldInput,command?:{keyHash:string;fingerprint:string}) {
    validateKey(input.key); validateDefinitionName(input.displayName); validateWorldType(input.worldType); validateAsset(input.thumbnailAssetKey??null); json(input.metadata??{});
    if(command){const prior=await this.createReceipt(command);if(prior)return this.world(prior);}
    const id=createCanonicalId<"pinoria_world">(),at=this.clock().toISOString();
    try{await this.commit(context,"PINORIA_WORLD_CREATED","pinoria_world",id,[this.db.prepare(`INSERT INTO pinoria_worlds(id,world_key,display_name,description_text,world_type,thumbnail_asset_key,metadata_json,status,created_by_user_id,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,'DRAFT',?,?,?,1)`).bind(id,input.key,input.displayName.trim(),(input.descriptionText??"").trim(),input.worldType,input.thumbnailAssetKey??null,JSON.stringify(input.metadata??{}),actorUserId,at,at),...(command?[this.db.prepare("INSERT INTO pinoria_world_create_receipts(key_hash,request_fingerprint,world_id,actor_user_id,created_at) VALUES(?,?,?,?,?)").bind(command.keyHash,command.fingerprint,id,actorUserId,at)]:[])],{key:input.key,worldType:input.worldType},at);}
    catch(error){if(command){const prior=await this.createReceipt(command);if(prior)return this.world(prior);}throw error;}
    return this.world(id);
  }

  private async createReceipt(command:{keyHash:string;fingerprint:string}){const row=await this.db.prepare("SELECT request_fingerprint,world_id FROM pinoria_world_create_receipts WHERE key_hash=?").bind(command.keyHash).first<{request_fingerprint:string;world_id:string}>();if(!row)return null;if(row.request_fingerprint!==command.fingerprint)conflict("World create idempotency key reused with different input");return parseCanonicalId<"pinoria_world">(row.world_id);}

  async updateWorld(context:RequestContext,id:CanonicalId<"pinoria_world">,input:UpdateWorldInput) {
    positiveVersion(input.expectedVersion);
    const current=await this.requireWorld(id);if(current.version!==input.expectedVersion)stale();
    if(input.displayName!==undefined)validateDefinitionName(input.displayName);if(input.worldType!==undefined)validateWorldType(input.worldType);if(input.status!==undefined)validateStatus(input.status);if(input.thumbnailAssetKey!==undefined)validateAsset(input.thumbnailAssetKey);if(input.metadata!==undefined)json(input.metadata);
    const displayName=input.displayName===undefined?current.displayName:input.displayName.trim(),descriptionText=input.descriptionText===undefined?current.descriptionText:input.descriptionText.trim(),worldType=input.worldType??current.worldType,thumbnailAssetKey=input.thumbnailAssetKey===undefined?current.thumbnailAssetKey:input.thumbnailAssetKey,metadata=input.metadata??parse(current.metadataJson),status=input.status??current.status;
    const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">();
    await this.versioned(context,"PINORIA_WORLD_UPDATED","pinoria_world",id,input.expectedVersion,this.db.prepare(`UPDATE pinoria_worlds SET display_name=?,description_text=?,world_type=?,thumbnail_asset_key=?,metadata_json=?,status=?,updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND version=?`).bind(displayName,descriptionText,worldType,thumbnailAssetKey,JSON.stringify(metadata),status,at,writeToken,id,input.expectedVersion),{status},at,writeToken);
    return this.world(id);
  }

  /** PAP-2143 / PNR-WORLD: publish only the validated DRAFT snapshot. */
  async activateWorld(context:RequestContext,id:CanonicalId<"pinoria_world">,expectedVersion:number,bucket:R2Bucket) {
    positiveVersion(expectedVersion);
    const current=await this.requireWorld(id);
    if(current.version!==expectedVersion||current.status!=="DRAFT")conflict("World is not the current draft");
    const scenes=await this.sceneRows(undefined,id),layers=await this.layerRows(undefined,id);
    const active=scenes.filter(s=>s.status==="ACTIVE");
    if(!active.length)invalid("World requires an active scene");
    const refs=new Map<string,string>();
    const add=(key:string|null,ext:string,mime:string)=>{
      if(!key||!new RegExp("^pinoria/world/uploads/[0-9a-f]{64}\\."+ext+"$").test(key))invalid("World requires governed media");
      refs.set(key,mime);
    };
    for(const scene of active){
      add(scene.baseAssetKey,"png","image/png");
      const rows=layers.filter(l=>l.sceneId===scene.id),character=rows.filter(l=>l.layerKind==="CHARACTER");
      if(character.length!==1||character[0]?.id!==scene.id||character[0].anchor!=="BOTTOM_CENTER"||character[0].enabled!==1)invalid("Scene requires its canonical Character");
      for(const layer of rows.filter(l=>l.layerKind==="MEDIA")){
        if(layer.mediaType==="PNG")add(layer.assetKey,"png","image/png");
        else if(layer.mediaType==="GIF")add(layer.assetKey,"gif","image/gif");
        else if(layer.mediaType==="WEBM")add(layer.assetKey,"webm","video/webm");
        else invalid("Invalid World media type");
        if(layer.posterAssetKey)add(layer.posterAssetKey,"png","image/png");
      }
    }
    const storage=new R2MediaStorage(bucket);
    for(const [key,mime] of refs){
      const stored=await storage.head(key);
      if(!stored||stored.mimeType!==mime||stored.customMetadata.source!=="PNR-WORLD/V1"||!/^[0-9a-f]{64}$/.test(stored.customMetadata.contentSha256??""))invalid("World requires validated media");
    }
    const sceneStamp=JSON.stringify(scenes.map(s=>({id:s.id,version:s.version}))),layerStamp=JSON.stringify(layers.map(l=>({id:l.id,version:l.version})));
    const at=this.clock().toISOString(),token=createCanonicalId<"pinoria_world_write_token">();
    const write=this.db.prepare(`UPDATE pinoria_worlds SET status='ACTIVE',updated_at=?,last_write_token=?,version=version+1
      WHERE id=? AND version=? AND status='DRAFT'
      AND (SELECT COUNT(*) FROM pinoria_world_scenes WHERE world_id=?)=json_array_length(?)
      AND NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE NOT EXISTS(SELECT 1 FROM pinoria_world_scenes s WHERE s.world_id=? AND s.id=json_extract(e.value,'$.id') AND s.version=json_extract(e.value,'$.version')))
      AND (SELECT COUNT(*) FROM pinoria_world_scene_layers l JOIN pinoria_world_scenes s ON s.id=l.scene_id WHERE s.world_id=?)=json_array_length(?)
      AND NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE NOT EXISTS(SELECT 1 FROM pinoria_world_scene_layers l JOIN pinoria_world_scenes s ON s.id=l.scene_id WHERE s.world_id=? AND l.id=json_extract(e.value,'$.id') AND l.version=json_extract(e.value,'$.version')))`).bind(at,token,id,expectedVersion,id,sceneStamp,sceneStamp,id,id,layerStamp,layerStamp,id);
    await this.versioned(context,"PINORIA_WORLD_UPDATED","pinoria_world",id,expectedVersion,write,{status:"ACTIVE",previousStatus:"DRAFT"},at,token);
    return this.world(id);
  }


  async deleteWorld(context:RequestContext,id:CanonicalId<"pinoria_world">,expectedVersion:number,force:boolean) {
    positiveVersion(expectedVersion);const current=await this.requireWorld(id);if(current.version!==expectedVersion)stale();const count=Number((await this.db.prepare(`SELECT COUNT(*) count FROM pinoria_world_instances WHERE world_id=?`).bind(id).first<{count:number}>())?.count??0);
    if(count>0&&!force)conflict("World has WorldInstances; Founder force delete is required");
    const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">(),[assertDelete,clearDelete]=this.deleteGuard("WORLD_DELETE",id,expectedVersion,writeToken),statements:D1PreparedStatement[]=[assertDelete];
    if(force)statements.push(this.db.prepare(`DELETE FROM pinoria_world_instances WHERE world_id=?`).bind(id));
    statements.push(this.db.prepare(`DELETE FROM pinoria_worlds WHERE id=? AND version=?`).bind(id,expectedVersion),clearDelete);
    await this.commit(context,"PINORIA_WORLD_DELETED","pinoria_world",id,statements,{force,instanceCount:count,key:current.key,expectedVersion},at);
    return { id, deleted:true, force };
  }

  async createScene(context:RequestContext,worldId:CanonicalId<"pinoria_world">,input:CreateSceneInput,command?:{keyHash:string;fingerprint:string;actorUserId:CanonicalId<"access_user">}) {
    positiveVersion(input.expectedWorldVersion);validateKey(input.key);validateDefinitionName(input.displayName??"");validateSceneBaseAsset(input.baseAssetKey);canvas(input.canvasWidth,input.canvasHeight);json(input.metadata??{});
    const replay=async()=>{if(!command)return null;const r=await this.db.prepare("SELECT request_fingerprint,scene_id FROM pinoria_world_scene_save_receipts WHERE key_hash=?").bind(command.keyHash).first<{request_fingerprint:string;scene_id:string}>();if(!r)return null;if(r.request_fingerprint!==command.fingerprint)conflict("Scene create idempotency key reused with different input");return parseCanonicalId<"pinoria_world_scene">(r.scene_id);};
    const previous=await replay();if(previous)return this.scene(previous);
    const world=await this.requireWorld(worldId);if(world.version!==input.expectedWorldVersion)stale();
    const at=this.clock().toISOString(),id=createCanonicalId<"pinoria_world_scene">(),characterId=id,writeToken=createCanonicalId<"pinoria_world_write_token">();
    const sortOrder=input.sortOrder??Number((await this.db.prepare(`SELECT COALESCE(MAX(sort_order),-1)+1 next FROM pinoria_world_scenes WHERE world_id=?`).bind(worldId).first<{next:number}>())?.next??0);
    const character=input.character??{};
    try{await this.commit(context,"PINORIA_WORLD_SCENE_CREATED","pinoria_world_scene",id,[
      this.db.prepare(`INSERT INTO pinoria_world_scenes(id,world_id,character_layer_id,scene_key,display_name,description_text,sort_order,status,canvas_width,canvas_height,base_asset_key,metadata_json,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,'ACTIVE',?,?,?,?,?,?,1)`).bind(id,worldId,characterId,input.key,(input.displayName??"").trim(),(input.descriptionText??"").trim(),sortOrder,input.canvasWidth,input.canvasHeight,input.baseAssetKey,JSON.stringify(input.metadata??{}),at,at),
      this.db.prepare(`INSERT INTO pinoria_world_scene_layers(id,scene_id,layer_key,display_name,layer_kind,media_type,asset_key,poster_asset_key,position_x,position_y,scale,z_index,anchor,enabled,metadata_json,created_at,updated_at,version) VALUES(?,?,'character','Character','CHARACTER',NULL,NULL,NULL,?,?,?,?,'BOTTOM_CENTER',1,'{}',?,?,1)`).bind(characterId,id,character.positionX??0,character.positionY??15,character.scale??1,character.zIndex??30,at,at),
      this.db.prepare(`UPDATE pinoria_worlds SET updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND version=?`).bind(at,writeToken,worldId,input.expectedWorldVersion),
      ...this.casGuard("WORLD",worldId,input.expectedWorldVersion+1,writeToken),
      ...(command?[this.db.prepare("INSERT INTO pinoria_world_scene_save_receipts(key_hash,request_fingerprint,scene_id,actor_user_id,result_json,created_at) VALUES(?,?,?,?,?,?)").bind(command.keyHash,command.fingerprint,id,command.actorUserId,JSON.stringify({sceneId:id,version:1,layerIds:[id]}),at)]:[]),
    ],{worldId,key:input.key,characterLayerId:characterId},at);}catch(error){const raced=await replay();if(raced)return this.scene(raced);throw error;}
    return this.scene(id);
  }

  async updateScene(context:RequestContext,id:CanonicalId<"pinoria_world_scene">,input:UpdateSceneInput) {
    positiveVersion(input.expectedVersion);
    const current=await this.requireScene(id);if(current.version!==input.expectedVersion)stale();
    if(input.displayName!==undefined)validateDefinitionName(input.displayName);if(input.baseAssetKey!==undefined)validateSceneBaseAsset(input.baseAssetKey);if(input.metadata!==undefined)json(input.metadata);
    const canvasWidth=input.canvasWidth??current.canvasWidth,canvasHeight=input.canvasHeight??current.canvasHeight;canvas(canvasWidth,canvasHeight);
    const displayName=input.displayName===undefined?current.displayName:input.displayName.trim(),descriptionText=input.descriptionText===undefined?current.descriptionText:input.descriptionText.trim(),sortOrder=input.sortOrder??current.sortOrder,status=input.status??current.status,baseAssetKey=input.baseAssetKey??current.baseAssetKey,metadata=input.metadata??parse(current.metadataJson);
    const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">();
    await this.versioned(context,"PINORIA_WORLD_SCENE_UPDATED","pinoria_world_scene",id,input.expectedVersion,this.db.prepare(`UPDATE pinoria_world_scenes SET display_name=?,description_text=?,sort_order=?,status=?,canvas_width=?,canvas_height=?,base_asset_key=?,metadata_json=?,updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND version=?`).bind(displayName,descriptionText,sortOrder,status,canvasWidth,canvasHeight,baseAssetKey,JSON.stringify(metadata),at,writeToken,id,input.expectedVersion),{status,sortOrder},at,writeToken);
    return this.scene(id);
  }

  async deleteScene(context:RequestContext,id:CanonicalId<"pinoria_world_scene">,expectedVersion:number) {
    positiveVersion(expectedVersion);const scene=await this.requireScene(id);if(scene.version!==expectedVersion)stale();const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">(),[assertDelete,clearDelete]=this.deleteGuard("SCENE_DELETE",id,expectedVersion,writeToken);
    await this.commit(context,"PINORIA_WORLD_SCENE_DELETED","pinoria_world_scene",id,[assertDelete,this.db.prepare(`DELETE FROM pinoria_world_scenes WHERE id=? AND version=?`).bind(id,expectedVersion),clearDelete],{worldId:scene.worldId,key:scene.key,expectedVersion},at);
    return {id,deleted:true};
  }

  async createMediaLayer(context:RequestContext,sceneId:CanonicalId<"pinoria_world_scene">,input:CreateLayerInput) {
    positiveVersion(input.expectedSceneVersion);validateKey(input.key);validateName(input.displayName);validateMedia(input.mediaType,input.assetKey,input.posterAssetKey??null);json(input.metadata??{});
    const scene=await this.requireScene(sceneId);if(scene.version!==input.expectedSceneVersion)stale();
    const id=createCanonicalId<"pinoria_world_scene_layer">(),at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">();
    await this.commit(context,"PINORIA_WORLD_LAYER_CREATED","pinoria_world_scene_layer",id,[
      this.db.prepare(`INSERT INTO pinoria_world_scene_layers(id,scene_id,layer_key,display_name,layer_kind,media_type,asset_key,poster_asset_key,position_x,position_y,scale,z_index,anchor,enabled,metadata_json,created_at,updated_at,version) VALUES(?,?,?,?,'MEDIA',?,?,?,?,?,?,?,'CENTER',?,?,?, ?,1)`).bind(id,sceneId,input.key,input.displayName.trim(),input.mediaType,input.assetKey,input.posterAssetKey??null,input.positionX??0,input.positionY??0,input.scale??1,input.zIndex??20,input.enabled===false?0:1,JSON.stringify(input.metadata??{}),at,at),
      this.db.prepare(`UPDATE pinoria_world_scenes SET updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND version=?`).bind(at,writeToken,sceneId,input.expectedSceneVersion),
      ...this.casGuard("SCENE",sceneId,input.expectedSceneVersion+1,writeToken),
    ],{sceneId,key:input.key,mediaType:input.mediaType},at);
    return this.layer(id);
  }

  async updateLayer(context:RequestContext,id:CanonicalId<"pinoria_world_scene_layer">,input:UpdateLayerInput) {
    positiveVersion(input.expectedVersion);placement(input.positionX,input.positionY,input.scale,input.zIndex);json(input.metadata??{});
    const current=await this.requireLayer(id);if(current.version!==input.expectedVersion)stale();const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">();
    const write=current.layerKind==="CHARACTER"
      ?this.db.prepare(`UPDATE pinoria_world_scene_layers SET position_x=?,position_y=?,scale=?,z_index=?,updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND version=? AND layer_kind='CHARACTER'`).bind(input.positionX,input.positionY,input.scale,input.zIndex,at,writeToken,id,input.expectedVersion)
      :(validateName(input.displayName??current.displayName),validateMedia(input.mediaType??current.mediaType!,input.assetKey??current.assetKey!,input.posterAssetKey===undefined?current.posterAssetKey:input.posterAssetKey),this.db.prepare(`UPDATE pinoria_world_scene_layers SET display_name=?,media_type=?,asset_key=?,poster_asset_key=?,position_x=?,position_y=?,scale=?,z_index=?,enabled=?,metadata_json=?,updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND version=? AND layer_kind='MEDIA'`).bind((input.displayName??current.displayName).trim(),input.mediaType??current.mediaType,input.assetKey??current.assetKey,input.posterAssetKey===undefined?current.posterAssetKey:input.posterAssetKey,input.positionX,input.positionY,input.scale,input.zIndex,input.enabled===undefined?current.enabled:(input.enabled?1:0),JSON.stringify(input.metadata??parse(current.metadataJson)),at,writeToken,id,input.expectedVersion));
    await this.versioned(context,"PINORIA_WORLD_LAYER_UPDATED","pinoria_world_scene_layer",id,input.expectedVersion,write,{sceneId:current.sceneId,layerKind:current.layerKind,zIndex:input.zIndex},at,writeToken);
    return this.layer(id);
  }

  async deleteLayer(context:RequestContext,id:CanonicalId<"pinoria_world_scene_layer">,expectedVersion:number) {
    positiveVersion(expectedVersion);const current=await this.requireLayer(id);if(current.version!==expectedVersion)stale();if(current.layerKind==="CHARACTER")invalid("Character layer is mandatory and cannot be deleted");const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">(),[assertDelete,clearDelete]=this.deleteGuard("LAYER_DELETE",id,expectedVersion,writeToken);
    await this.commit(context,"PINORIA_WORLD_LAYER_DELETED","pinoria_world_scene_layer",id,[assertDelete,this.db.prepare(`DELETE FROM pinoria_world_scene_layers WHERE id=? AND version=? AND layer_kind='MEDIA'`).bind(id,expectedVersion),clearDelete],{sceneId:current.sceneId,key:current.key,expectedVersion},at);
    return {id,deleted:true};
  }

  async learners() {
    const rows=(await this.db.prepare(`SELECT s.id,s.display_name displayName,s.status,COUNT(wi.id) instanceCount,MAX(CASE WHEN wi.status='LIVE' THEN wi.id END) liveInstanceId FROM student_profile_identity_view s LEFT JOIN pinoria_world_instances wi ON wi.student_profile_id=s.id WHERE s.status='ACTIVE' GROUP BY s.id,s.display_name,s.status ORDER BY s.display_name,s.id`).all<StudentRow>()).results;
    return { learners:rows.map(row=>({id:parseCanonicalId<"student_profile">(row.id),displayName:row.displayName,status:row.status,instanceCount:Number(row.instanceCount),liveInstanceId:row.liveInstanceId?parseCanonicalId<"pinoria_world_instance">(row.liveInstanceId):null})) };
  }

  async instanceDirectory(filter:{query?:string|undefined;worldId?:string|undefined;status?:PinoriaWorldInstanceStatus|undefined;limit?:number|undefined;offset?:number|undefined;sortKey?:string|undefined;sortDirection?:"ASC"|"DESC"|undefined}={}) {
    const limit=filter.limit??25,offset=filter.offset??0;
    if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0)invalid("Invalid instance directory page");
    const sortColumns:Record<string,string>={grantedAt:"wi.granted_at",studentName:"s.display_name",worldName:"w.display_name",status:"wi.status",label:"wi.display_label"};
    const sortKey=filter.sortKey??"grantedAt",sort=sortColumns[sortKey];
    if(!sort||!["ASC","DESC"].includes(filter.sortDirection??"DESC"))invalid("Invalid instance directory sort");
    if(filter.status&&!["LIVE","INACTIVE","REVOKED"].includes(filter.status))invalid("Invalid instance status");
    const clauses:string[]=[],values:(string|number)[]=[];
    if(filter.query?.trim()){
      const q=filter.query.trim().toLowerCase().slice(0,120);
      clauses.push("(INSTR(LOWER(s.display_name),?)>0 OR INSTR(LOWER(s.id),?)>0 OR INSTR(LOWER(w.display_name),?)>0 OR INSTR(LOWER(w.world_key),?)>0 OR INSTR(LOWER(wi.display_label),?)>0 OR INSTR(LOWER(wi.id),?)>0)");
      values.push(q,q,q,q,q,q);
    }
    if(filter.worldId){clauses.push("wi.world_id=?");values.push(filter.worldId);}
    if(filter.status){clauses.push("wi.status=?");values.push(filter.status);}
    const from=" FROM pinoria_world_instances wi JOIN student_profile_identity_view s ON s.id=wi.student_profile_id JOIN pinoria_worlds w ON w.id=wi.world_id";
    const where=clauses.length?" WHERE "+clauses.join(" AND "):"";
    const count=await this.db.prepare("SELECT COUNT(*) total"+from+where).bind(...values).first<{total:number}>();
    const direction=filter.sortDirection??"DESC";
    const rows=(await this.db.prepare("SELECT wi.id,wi.student_profile_id studentProfileId,s.display_name studentDisplayName,wi.world_id worldId,w.display_name worldName,w.world_key worldKey,w.world_type worldType,wi.display_label displayLabel,wi.status,wi.granted_at grantedAt"+from+where+" ORDER BY "+sort+" "+direction+",wi.id ASC LIMIT ? OFFSET ?").bind(...values,limit,offset).all<{
      id:string;studentProfileId:string;studentDisplayName:string;worldId:string;worldName:string;worldKey:string;worldType:string;displayLabel:string;status:PinoriaWorldInstanceStatus;grantedAt:string
    }>()).results;
    return {items:rows,total:Number(count?.total??0),limit,offset};
  }

  async studentInstances(studentProfileId:CanonicalId<"student_profile">) {
    const student=await this.requireStudent(studentProfileId),instances=await this.instanceRows(studentProfileId);
    return { student:{id:studentProfileId,displayName:student.display_name}, instances:await Promise.all(instances.map(row=>this.projectInstance(row,false))) };
  }

  async grantWorld(context:RequestContext,actorUserId:CanonicalId<"access_user">,studentProfileId:CanonicalId<"student_profile">,worldId:CanonicalId<"pinoria_world">,displayLabel?:string) {
    const [student,world]=await Promise.all([this.requireStudent(studentProfileId),this.requireWorld(worldId)]);if(world.status==="ARCHIVED")conflict("Archived World cannot be granted");
    const id=createCanonicalId<"pinoria_world_instance">(),at=this.clock().toISOString(),label=(displayLabel?.trim()||`${world.displayName} · Manual grant`);validateLabel(label);
    const scenes=await this.sceneRows(undefined,worldId),statements:D1PreparedStatement[]=[this.db.prepare(`INSERT INTO pinoria_world_instances(id,student_profile_id,world_id,display_label,status,metadata_json,granted_by_user_id,granted_at,revoked_at,created_at,updated_at,version) VALUES(?,?,?,?, 'INACTIVE','{}',?,?,NULL,?,?,1)`).bind(id,studentProfileId,worldId,label,actorUserId,at,at,at)];
    scenes.forEach((scene)=>statements.push(this.db.prepare(`INSERT INTO pinoria_world_instance_scene_states(world_instance_id,scene_id,accessible,updated_by_user_id,updated_at) VALUES(?,?,?,?,?)`).bind(id,scene.id,0,actorUserId,at)));
    await this.commit(context,"PINORIA_WORLD_INSTANCE_GRANTED","pinoria_world_instance",id,statements,{studentProfileId,worldId,displayLabel:label,studentDisplayName:student.display_name},at);
    return this.instance(id);
  }

  async setLive(context:RequestContext,actorUserId:CanonicalId<"access_user">,id:CanonicalId<"pinoria_world_instance">) {
    const target=await this.requireInstance(id);if(target.status==="REVOKED")conflict("Revoked WorldInstance must be reactivated before Set LIVE");const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">(),[assertState,clearState]=this.instanceGuard("INSTANCE_ACTIVE",id,target.version,writeToken);
    await this.commit(context,"PINORIA_WORLD_INSTANCE_SET_LIVE","pinoria_world_instance",id,[
      assertState,
      this.db.prepare(`UPDATE pinoria_world_instances SET status='INACTIVE',updated_at=?,version=version+1 WHERE student_profile_id=? AND status='LIVE' AND id<>?`).bind(at,target.studentProfileId,id),
      this.db.prepare(`UPDATE pinoria_world_instances SET status='LIVE',revoked_at=NULL,updated_at=?,version=version+1 WHERE id=? AND student_profile_id=? AND status<>'REVOKED' AND version=?`).bind(at,id,target.studentProfileId,target.version),
      clearState,
    ],{studentProfileId:target.studentProfileId,actorUserId,expectedVersion:target.version},at);
    return this.instance(id);
  }

  async revoke(context:RequestContext,actorUserId:CanonicalId<"access_user">,id:CanonicalId<"pinoria_world_instance">) {
    const current=await this.requireInstance(id);if(current.status==="REVOKED")return this.instance(id);const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">(),[assertState,clearState]=this.instanceGuard("INSTANCE_REVOKE",id,current.version,writeToken);
    await this.commit(context,"PINORIA_WORLD_INSTANCE_REVOKED","pinoria_world_instance",id,[assertState,this.db.prepare(`UPDATE pinoria_world_instances SET status='REVOKED',revoked_at=?,updated_at=?,version=version+1 WHERE id=? AND status<>'REVOKED' AND version=?`).bind(at,at,id,current.version),clearState],{studentProfileId:current.studentProfileId,actorUserId,expectedVersion:current.version},at);return this.instance(id);
  }

  async reactivate(context:RequestContext,actorUserId:CanonicalId<"access_user">,id:CanonicalId<"pinoria_world_instance">) {
    const current=await this.requireInstance(id);if(current.status!=="REVOKED")return this.instance(id);const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">(),[assertState,clearState]=this.instanceGuard("INSTANCE_REACTIVATE",id,current.version,writeToken);
    await this.commit(context,"PINORIA_WORLD_INSTANCE_REACTIVATED","pinoria_world_instance",id,[assertState,this.db.prepare(`UPDATE pinoria_world_instances SET status='INACTIVE',revoked_at=NULL,updated_at=?,version=version+1 WHERE id=? AND status='REVOKED' AND version=?`).bind(at,id,current.version),clearState],{studentProfileId:current.studentProfileId,actorUserId,expectedVersion:current.version},at);return this.instance(id);
  }

  async deleteInstance(context:RequestContext,id:CanonicalId<"pinoria_world_instance">) { const current=await this.requireInstance(id),at=this.clock().toISOString();await this.commit(context,"PINORIA_WORLD_INSTANCE_DELETED","pinoria_world_instance",id,[this.db.prepare(`DELETE FROM pinoria_world_instances WHERE id=?`).bind(id)],{studentProfileId:current.studentProfileId,worldId:current.worldId},at);return{id,deleted:true}; }

  async setSceneAccess(context:RequestContext,actorUserId:CanonicalId<"access_user">,id:CanonicalId<"pinoria_world_instance">,sceneId:CanonicalId<"pinoria_world_scene">,accessible:boolean) {
    const instance=await this.requireInstance(id);if(instance.status==="REVOKED")conflict("Revoked WorldInstance cannot be configured");const at=this.clock().toISOString(),writeToken=createCanonicalId<"pinoria_world_write_token">(),[assertState,clearState]=this.instanceGuard("INSTANCE_ACTIVE",id,instance.version,writeToken);
    await this.commit(context,"PINORIA_WORLD_INSTANCE_SCENE_CONFIGURED","pinoria_world_instance",id,[assertState,this.db.prepare(`INSERT INTO pinoria_world_instance_scene_states(world_instance_id,scene_id,accessible,updated_by_user_id,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(world_instance_id,scene_id) DO UPDATE SET accessible=excluded.accessible,updated_by_user_id=excluded.updated_by_user_id,updated_at=excluded.updated_at`).bind(id,sceneId,accessible?1:0,actorUserId,at),clearState],{sceneId,accessible,expectedInstanceVersion:instance.version},at);return this.instance(id);
  }

  async setLayerUnlock(context:RequestContext,actorUserId:CanonicalId<"access_user">,id:CanonicalId<"pinoria_world_instance">,layerId:CanonicalId<"pinoria_world_scene_layer">,unlocked:boolean) {
    const instance=await this.requireInstance(id);if(instance.status==="REVOKED")conflict("Revoked WorldInstance cannot be configured");const layer=await this.requireLayer(layerId);if(layer.layerKind!=="MEDIA")invalid("Character layer is always on and is not unlockable");
    const membership=await this.db.prepare(`SELECT 1 ok FROM pinoria_world_scenes WHERE id=? AND world_id=?`).bind(layer.sceneId,instance.worldId).first<{ok:number}>();if(!membership)invalid("Layer does not belong to this WorldInstance");const at=this.clock().toISOString();
    const writeToken=createCanonicalId<"pinoria_world_write_token">(),[assertState,clearState]=this.instanceGuard("INSTANCE_ACTIVE",id,instance.version,writeToken);
    const write=unlocked?this.db.prepare(`INSERT OR IGNORE INTO pinoria_world_instance_layer_unlocks(world_instance_id,layer_id,unlocked_by_user_id,unlocked_at) VALUES(?,?,?,?)`).bind(id,layerId,actorUserId,at):this.db.prepare(`DELETE FROM pinoria_world_instance_layer_unlocks WHERE world_instance_id=? AND layer_id=?`).bind(id,layerId);
    await this.commit(context,unlocked?"PINORIA_WORLD_LAYER_UNLOCKED":"PINORIA_WORLD_LAYER_RELOCKED","pinoria_world_instance",id,[assertState,write,clearState],{layerId,sceneId:layer.sceneId,unlocked,expectedInstanceVersion:instance.version},at);return this.instance(id);
  }

  async instance(id:CanonicalId<"pinoria_world_instance">) { const row=await this.requireInstance(id);return this.projectInstance(row,true); }
  async liveForStudent(studentProfileId:CanonicalId<"student_profile">, withCharacter = true) { const row=await this.db.prepare(`SELECT id,student_profile_id studentProfileId,world_id worldId,display_label displayLabel,status,metadata_json metadataJson,granted_at grantedAt,revoked_at revokedAt,version FROM pinoria_world_instances WHERE student_profile_id=? AND status='LIVE'`).bind(studentProfileId).first<InstanceRow>();return row?this.projectInstance(row,withCharacter):null; }

  private async projectInstance(row:InstanceRow,withCharacter:boolean) {
    const [world,sceneStates,unlocks]=await Promise.all([this.world(parseCanonicalId<"pinoria_world">(row.worldId)),this.sceneStateRows(parseCanonicalId<"pinoria_world_instance">(row.id)),this.unlockRows(parseCanonicalId<"pinoria_world_instance">(row.id))]);
    const access=new Map(sceneStates.map(item=>[item.sceneId,Boolean(item.accessible)])),unlocked=new Set(unlocks.map(item=>item.layerId));
    return {id:parseCanonicalId<"pinoria_world_instance">(row.id),studentProfileId:parseCanonicalId<"student_profile">(row.studentProfileId),worldId:parseCanonicalId<"pinoria_world">(row.worldId),displayLabel:row.displayLabel,status:row.status,metadata:parse(row.metadataJson),grantedAt:row.grantedAt,revokedAt:row.revokedAt,version:row.version,world,sceneAccess:Object.fromEntries(world.scenes.map(scene=>[scene.id,access.get(scene.id)??false])),unlockedLayerIds:[...unlocked],...(withCharacter?{character:await this.characterProjection(parseCanonicalId<"student_profile">(row.studentProfileId))}:{})};
  }

  private async characterProjection(studentProfileId:CanonicalId<"student_profile">) {
    const row=await this.db.prepare(`SELECT c.id characterId,c.config_json configJson FROM student_profile_identity_view s LEFT JOIN pinoria_characters c ON c.student_profile_id=s.id WHERE s.id=? AND s.status='ACTIVE'`).bind(studentProfileId).first<CharacterRow>();
    if(!row?.characterId||!row.configJson)return null;
    const render=await new PinoriaWardrobeService(this.db,this.clock).renderProjection(studentProfileId);
    const variants=(await this.db.prepare(`SELECT ls.slot,v.id variantId,v.render_mode renderMode,v.asset_key assetKey,v.poster_asset_key posterAssetKey,v.render_metadata_json renderMetadataJson FROM pinoria_character_loadout_slots ls JOIN pinoria_wearable_variants v ON v.id=ls.variant_id WHERE ls.character_id=? ORDER BY ls.slot`).bind(row.characterId).all<WardVariantRow>()).results;
    return {id:parseCanonicalId<"pinoria_character">(row.characterId),config:parse(row.configJson),wardRender:render?{mode:render.mode,webmAssetKey:render.webmAssetKey,variants:variants.map(item=>({slot:item.slot,variantId:item.variantId,renderMode:item.renderMode,assetKey:item.assetKey,posterAssetKey:item.posterAssetKey,renderMetadata:parse(item.renderMetadataJson)}))}:null};
  }

  private async world(id:CanonicalId<"pinoria_world">) { const [world,scenes,layers]=await Promise.all([this.requireWorld(id),this.sceneRows(undefined,id),this.layerRows(undefined,id)]);return projectWorld(world,scenes,layers); }
  private async scene(id:CanonicalId<"pinoria_world_scene">) { const row=await this.requireScene(id),layers=await this.layerRows(undefined,undefined,id);return projectScene(row,layers); }
  private async layer(id:CanonicalId<"pinoria_world_scene_layer">) { return projectLayer(await this.requireLayer(id)); }
  private async requireWorld(id:CanonicalId<"pinoria_world">){const row=await this.db.prepare(`SELECT id,world_key key,display_name displayName,description_text descriptionText,world_type worldType,thumbnail_asset_key thumbnailAssetKey,metadata_json metadataJson,status,version FROM pinoria_worlds WHERE id=?`).bind(id).first<WorldRow>();if(!row)notFound("World");return row;}
  private async requireScene(id:CanonicalId<"pinoria_world_scene">){const row=await this.db.prepare(`SELECT id,world_id worldId,scene_key key,display_name displayName,description_text descriptionText,sort_order sortOrder,status,canvas_width canvasWidth,canvas_height canvasHeight,base_asset_key baseAssetKey,metadata_json metadataJson,version FROM pinoria_world_scenes WHERE id=?`).bind(id).first<SceneRow>();if(!row)notFound("Scene");return row;}
  private async requireLayer(id:CanonicalId<"pinoria_world_scene_layer">){const row=await this.db.prepare(`SELECT id,scene_id sceneId,layer_key key,display_name displayName,layer_kind layerKind,media_type mediaType,asset_key assetKey,poster_asset_key posterAssetKey,position_x positionX,position_y positionY,scale,z_index zIndex,anchor,enabled,metadata_json metadataJson,version FROM pinoria_world_scene_layers WHERE id=?`).bind(id).first<LayerRow>();if(!row)notFound("Layer");return row;}
  private async requireInstance(id:CanonicalId<"pinoria_world_instance">){const row=await this.db.prepare(`SELECT id,student_profile_id studentProfileId,world_id worldId,display_label displayLabel,status,metadata_json metadataJson,granted_at grantedAt,revoked_at revokedAt,version FROM pinoria_world_instances WHERE id=?`).bind(id).first<InstanceRow>();if(!row)notFound("WorldInstance");return row;}
  private async requireStudent(id:CanonicalId<"student_profile">){const row=await this.db.prepare(`SELECT id,display_name,status FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'`).bind(id).first<{id:string;display_name:string;status:string}>();if(!row)notFound("Student");return row;}
  private async worldRows(){return(await this.db.prepare(`SELECT id,world_key key,display_name displayName,description_text descriptionText,world_type worldType,thumbnail_asset_key thumbnailAssetKey,metadata_json metadataJson,status,version FROM pinoria_worlds ORDER BY CASE status WHEN 'ACTIVE' THEN 0 WHEN 'DRAFT' THEN 1 ELSE 2 END,display_name,id`).all<WorldRow>()).results;}
  private async sceneRows(id?:CanonicalId<"pinoria_world_scene">,worldId?:CanonicalId<"pinoria_world">){const where=id?" WHERE id=?":worldId?" WHERE world_id=?":"";const value=id??worldId;const sql=`SELECT id,world_id worldId,scene_key key,display_name displayName,description_text descriptionText,sort_order sortOrder,status,canvas_width canvasWidth,canvas_height canvasHeight,base_asset_key baseAssetKey,metadata_json metadataJson,version FROM pinoria_world_scenes${where} ORDER BY world_id,sort_order,id`;return value?(await this.db.prepare(sql).bind(value).all<SceneRow>()).results:(await this.db.prepare(sql).all<SceneRow>()).results;}
  private async layerRows(id?:CanonicalId<"pinoria_world_scene_layer">,worldId?:CanonicalId<"pinoria_world">,sceneId?:CanonicalId<"pinoria_world_scene">){let sql=`SELECT l.id,l.scene_id sceneId,l.layer_key key,l.display_name displayName,l.layer_kind layerKind,l.media_type mediaType,l.asset_key assetKey,l.poster_asset_key posterAssetKey,l.position_x positionX,l.position_y positionY,l.scale,l.z_index zIndex,l.anchor,l.enabled,l.metadata_json metadataJson,l.version FROM pinoria_world_scene_layers l`;let value:string|undefined;if(id){sql+=` WHERE l.id=?`;value=id;}else if(worldId){sql+=` JOIN pinoria_world_scenes s ON s.id=l.scene_id WHERE s.world_id=?`;value=worldId;}else if(sceneId){sql+=` WHERE l.scene_id=?`;value=sceneId;}sql+=` ORDER BY l.scene_id,l.z_index,l.id`;return value?(await this.db.prepare(sql).bind(value).all<LayerRow>()).results:(await this.db.prepare(sql).all<LayerRow>()).results;}
  private async instanceRows(studentProfileId:CanonicalId<"student_profile">){return(await this.db.prepare(`SELECT id,student_profile_id studentProfileId,world_id worldId,display_label displayLabel,status,metadata_json metadataJson,granted_at grantedAt,revoked_at revokedAt,version FROM pinoria_world_instances WHERE student_profile_id=? ORDER BY CASE status WHEN 'LIVE' THEN 0 WHEN 'INACTIVE' THEN 1 ELSE 2 END,granted_at DESC,id`).bind(studentProfileId).all<InstanceRow>()).results;}
  private async sceneStateRows(instanceId:CanonicalId<"pinoria_world_instance">){return(await this.db.prepare(`SELECT world_instance_id worldInstanceId,scene_id sceneId,accessible FROM pinoria_world_instance_scene_states WHERE world_instance_id=?`).bind(instanceId).all<SceneStateRow>()).results;}
  private async unlockRows(instanceId:CanonicalId<"pinoria_world_instance">){return(await this.db.prepare(`SELECT world_instance_id worldInstanceId,layer_id layerId FROM pinoria_world_instance_layer_unlocks WHERE world_instance_id=?`).bind(instanceId).all<UnlockRow>()).results;}

  private casGuard(subjectKind:"WORLD"|"SCENE"|"LAYER",subjectId:string,expectedVersion:number,writeToken:string):D1PreparedStatement[]{return[
    this.db.prepare(`INSERT INTO pinoria_world_write_assertions(write_token,subject_kind,subject_id,expected_version) VALUES(?,?,?,?)`).bind(writeToken,subjectKind,subjectId,expectedVersion),
    this.db.prepare(`DELETE FROM pinoria_world_write_assertions WHERE write_token=?`).bind(writeToken),
  ];}
  private deleteGuard(subjectKind:"WORLD_DELETE"|"SCENE_DELETE"|"LAYER_DELETE",subjectId:string,expectedVersion:number,writeToken:string):[D1PreparedStatement,D1PreparedStatement]{return[
    this.db.prepare(`INSERT INTO pinoria_world_write_assertions(write_token,subject_kind,subject_id,expected_version) VALUES(?,?,?,?)`).bind(writeToken,subjectKind,subjectId,expectedVersion),
    this.db.prepare(`DELETE FROM pinoria_world_write_assertions WHERE write_token=?`).bind(writeToken),
  ];}
  private instanceGuard(subjectKind:"INSTANCE_ACTIVE"|"INSTANCE_REVOKE"|"INSTANCE_REACTIVATE",subjectId:string,expectedVersion:number,writeToken:string):[D1PreparedStatement,D1PreparedStatement]{return[
    this.db.prepare(`INSERT INTO pinoria_world_write_assertions(write_token,subject_kind,subject_id,expected_version) VALUES(?,?,?,?)`).bind(writeToken,subjectKind,subjectId,expectedVersion),
    this.db.prepare(`DELETE FROM pinoria_world_write_assertions WHERE write_token=?`).bind(writeToken),
  ];}
  private async commit(context:RequestContext,action:string,subjectType:string,subjectId:string,writes:D1PreparedStatement[],payload:Record<string,unknown>,at:string){const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action,subjectType,subjectId as never,payload,undefined,at));try{await this.db.batch([...writes,audit]);}catch(error){mapWriteError(error);}}
  private async versioned(context:RequestContext,action:string,subjectType:string,subjectId:string,expectedVersion:number,write:D1PreparedStatement,payload:Record<string,unknown>,at:string,writeToken:string){const subjectKind=subjectType==="pinoria_world"?"WORLD":subjectType==="pinoria_world_scene"?"SCENE":"LAYER";await this.commit(context,action,subjectType,subjectId,[write,...this.casGuard(subjectKind,subjectId,expectedVersion+1,writeToken)],{...payload,expectedVersion,nextVersion:expectedVersion+1},at);}
}

function projectWorld(world:WorldRow,scenes:SceneRow[],layers:LayerRow[]){return{id:parseCanonicalId<"pinoria_world">(world.id),key:world.key,displayName:world.displayName,descriptionText:world.descriptionText,worldType:world.worldType,thumbnailAssetKey:world.thumbnailAssetKey,metadata:parse(world.metadataJson),status:world.status,version:world.version,scenes:scenes.filter(scene=>scene.worldId===world.id).map(scene=>projectScene(scene,layers))};}
function projectScene(scene:SceneRow,layers:LayerRow[]){return{id:parseCanonicalId<"pinoria_world_scene">(scene.id),worldId:parseCanonicalId<"pinoria_world">(scene.worldId),key:scene.key,displayName:scene.displayName,descriptionText:scene.descriptionText,sortOrder:scene.sortOrder,status:scene.status,canvasWidth:scene.canvasWidth,canvasHeight:scene.canvasHeight,baseAssetKey:scene.baseAssetKey,metadata:parse(scene.metadataJson),version:scene.version,layers:layers.filter(layer=>layer.sceneId===scene.id).map(projectLayer)};}
function projectLayer(layer:LayerRow){return{id:parseCanonicalId<"pinoria_world_scene_layer">(layer.id),sceneId:parseCanonicalId<"pinoria_world_scene">(layer.sceneId),key:layer.key,displayName:layer.displayName,kind:layer.layerKind,mediaType:layer.mediaType,assetKey:layer.assetKey,posterAssetKey:layer.posterAssetKey,positionX:layer.positionX,positionY:layer.positionY,scale:layer.scale,zIndex:layer.zIndex,anchor:layer.anchor,enabled:Boolean(layer.enabled),metadata:parse(layer.metadataJson),version:layer.version};}
function parse(value:string):Record<string,unknown>{try{const parsed=JSON.parse(value) as unknown;if(parsed&&typeof parsed==="object"&&!Array.isArray(parsed))return parsed as Record<string,unknown>;}catch{return{};}return{};}
function json(value:Record<string,unknown>){try{JSON.stringify(value);}catch{invalid("Metadata must be JSON serializable");}}
function validateKey(value:string){if(!value||value!==value.trim()||value!==value.toLowerCase()||value.length>100||!/^[a-z0-9][a-z0-9._-]*$/.test(value))invalid("Key is invalid");}
function validateDefinitionName(value:string){if(value.trim().length>140)invalid("Display name is invalid");}
function validateName(value:string){if(!value?.trim()||value.trim().length>140)invalid("Display name is invalid");}
function validateLabel(value:string){if(!value.trim()||value.trim().length>180)invalid("WorldInstance label is invalid");}
function validateWorldType(value:string){if(!["CORE","SUMMER","SPECIAL","OTHER"].includes(value))invalid("World type is invalid");}
function validateStatus(value:string){if(!["DRAFT","ACTIVE","ARCHIVED"].includes(value))invalid("World status is invalid");}
function validateAsset(value:string|null){if(value!==null&&(!value.trim()||value.length>500))invalid("Asset key is invalid");}
function validateSceneBaseAsset(value:string){if(!WORLD_PNG_ASSET.test(value))invalid("Scene base asset must be a governed Pinoria World PNG");}
function validateMedia(type:string,asset:string,poster:string|null){if(!["PNG","WEBM","GIF"].includes(type))invalid("Media layer is invalid");const expected=type==="PNG"?WORLD_PNG_ASSET:type==="GIF"?WORLD_GIF_ASSET:WORLD_WEBM_ASSET;if(!expected.test(asset))invalid("Media layer asset must be a governed Pinoria World asset matching its media type");if(poster!==null&&!WORLD_PNG_ASSET.test(poster))invalid("Poster asset must be a governed Pinoria World PNG");}
const WORLD_PNG_ASSET=/^pinoria\/world\/uploads\/[0-9a-f]{64}\.png$/;
const WORLD_GIF_ASSET=/^pinoria\/world\/uploads\/[0-9a-f]{64}\.gif$/;
const WORLD_WEBM_ASSET=/^pinoria\/world\/uploads\/[0-9a-f]{64}\.webm$/;
function canvas(width:number,height:number){if(!Number.isInteger(width)||!Number.isInteger(height)||width<320||height<320||width>8192||height>8192)invalid("Scene canvas is invalid");}
function placement(x:number,y:number,scale:number,z:number){if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(scale)||scale<=0||scale>10||!Number.isInteger(z)||z<-10000||z>10000)invalid("Layer placement is invalid");}
function positiveVersion(value:number){if(!Number.isSafeInteger(value)||value<1)invalid("Expected version is invalid");}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function stale():never{conflict("World state is stale; refresh and retry");}
function notFound(subject:string):never{throw new DomainError({code:ErrorCode.NotFound,message:`${subject} was not found`,category:"not_found",httpStatus:404});}
function mapWriteError(error:unknown):never{const text=String(error);if(text.includes("PINORIA_WORLD_STALE"))stale();if(text.includes("UNIQUE constraint failed: pinoria_worlds.world_key"))invalid("World key already exists");if(text.includes("UNIQUE constraint failed: pinoria_world_scenes.world_id, pinoria_world_scenes.scene_key"))invalid("Scene key already exists in this World");if(text.includes("UNIQUE constraint failed: pinoria_world_scenes.world_id, pinoria_world_scenes.sort_order"))conflict("Scene order is already occupied");if(text.includes("UNIQUE constraint failed: pinoria_world_scene_layers.scene_id, pinoria_world_scene_layers.layer_key"))invalid("Layer key already exists in this Scene");if(text.includes("UNIQUE constraint failed: pinoria_world_instances.student_profile_id"))conflict("Student already has a LIVE WorldInstance");if(text.includes("PINORIA_WORLD_CHARACTER_LAYER_REQUIRED"))invalid("Character layer is mandatory and cannot be deleted or disabled");if(text.includes("PINORIA_WORLD_SCENE_INSTANCE_MISMATCH"))invalid("Scene does not belong to this WorldInstance");if(text.includes("PINORIA_WORLD_LAYER_INSTANCE_MISMATCH"))invalid("Layer does not belong to this WorldInstance or is not unlockable");if(text.includes("FOREIGN KEY constraint failed"))conflict("World operation is blocked by referenced state");throw error;}
