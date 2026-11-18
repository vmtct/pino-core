/** PAP-2139: private HO atomic existing-scene command. Mount only after receipt migration. */
import {parseSceneSave} from "./world-scene-save-command";
import {R2MediaStorage} from "../../media/infrastructure/r2/r2-media-storage";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import type {RequestContext} from "../../../app/request-context";
import {createCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";

type PriorLayer={id:string;layer_key:string;layer_kind:string;media_type:string|null;asset_key:string|null;version:number};
type SaveResult={sceneId:string;version:number;layerIds:string[]};
type Receipt={request_fingerprint:string;result_json:string};
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function stale():never{conflict("World scene or layer state is stale; refresh and retry");}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("");}
export async function saveHoWorldScene(db:D1Database,bucket:R2Bucket,context:RequestContext,sceneId:string,body:unknown,idempotencyKey:string|undefined,authorizeDelete:()=>Promise<void>):Promise<SaveResult>{
 const command=parseSceneSave(sceneId,body),key=idempotencyKey?.trim();
 if(!key||key.length>200)invalid("Scene save idempotency key is required");
 if(context.actor?.actorType!=="user")invalid("Scene save requires an authenticated actor");
 const actor=context.actor.actorId, keyHash=await hash(key),fingerprint=await hash(JSON.stringify([actor,sceneId,command]));
 async function replay():Promise<SaveResult|null>{
  const row=await db.prepare("SELECT request_fingerprint,result_json FROM pinoria_world_scene_save_receipts WHERE key_hash=?").bind(keyHash).first<Receipt>();
  if(!row)return null;if(row.request_fingerprint!==fingerprint)conflict("Scene save idempotency key reused with different input");
  return JSON.parse(row.result_json) as SaveResult;
 }
 if(command.deletedLayerIds.length)await authorizeDelete();
 const priorReceipt=await replay();if(priorReceipt)return priorReceipt;
 const scene=await db.prepare("SELECT version FROM pinoria_world_scenes WHERE id=?").bind(sceneId).first<{version:number}>();
 if(!scene)throw new DomainError({code:ErrorCode.NotFound,message:"Scene was not found",category:"not_found",httpStatus:404});
 if(scene.version!==command.expectedVersion)stale();
 const prior=(await db.prepare("SELECT id,layer_key,layer_kind,media_type,asset_key,version FROM pinoria_world_scene_layers WHERE scene_id=?").bind(sceneId).all<PriorLayer>()).results;
 const byId=new Map(prior.map(x=>[x.id,x]));
 if(prior.length!==command.expectedLayers.length||command.expectedLayers.some(x=>byId.get(x.id)?.version!==x.version))stale();
 for(const deleted of command.deletedLayerIds)if(byId.get(deleted)?.layer_kind!=="MEDIA")invalid("Only media layers can be removed");
 const storage=new R2MediaStorage(bucket),refs=new Map<string,string>();
 refs.set(command.baseAssetKey,"image/png");
 for(const l of command.layers){
  const old=l.id?byId.get(l.id):undefined;
  if(l.kind==="CHARACTER"){if(old?.layer_kind!=="CHARACTER")invalid("Character identity is immutable");continue;}
  if(l.id&&(old?.layer_kind!=="MEDIA"||old.layer_key!==l.key))invalid("Media layer identity is immutable");
  if(l.mediaType==="WEBM"&&(old?.media_type!=="WEBM"||old.asset_key!==l.assetKey))invalid("Legacy WEBM cannot be introduced or replaced");
  refs.set(l.assetKey,l.mediaType==="GIF"?"image/gif":l.mediaType==="WEBM"?"video/webm":"image/png");
  if(l.posterAssetKey)refs.set(l.posterAssetKey,"image/png");
 }
 for(const [asset,mime] of refs){
  const stored=await storage.head(asset);
  if(!stored||stored.mimeType!==mime||stored.customMetadata.source!=="PNR-WORLD/V1"||!/^[0-9a-f]{64}$/.test(stored.customMetadata.contentSha256??""))invalid("Scene asset must reference a validated World upload");
 }
 const at=new Date().toISOString(),token=createCanonicalId<"pinoria_world_write_token">(),nextVersion=command.expectedVersion+1,expected=JSON.stringify(command.expectedLayers);
 const result:SaveResult={sceneId,version:nextVersion,layerIds:[]};
 const writes:D1PreparedStatement[]=[
  db.prepare("UPDATE pinoria_world_scenes SET display_name=?,description_text=?,base_asset_key=?,updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND version=?").bind(command.displayName,command.descriptionText,command.baseAssetKey,at,token,sceneId,command.expectedVersion),
  db.prepare("INSERT INTO pinoria_world_write_assertions(write_token,subject_kind,subject_id,expected_version) SELECT ?,'SCENE',?,CASE WHEN (SELECT count(*) FROM pinoria_world_scene_layers WHERE scene_id=?)=json_array_length(?) AND NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE NOT EXISTS(SELECT 1 FROM pinoria_world_scene_layers l WHERE l.scene_id=? AND l.id=json_extract(e.value,'$.id') AND l.version=json_extract(e.value,'$.version'))) AND (SELECT count(DISTINCT json_extract(value,'$.id')) FROM json_each(?))=json_array_length(?) THEN ? ELSE ? END").bind(token,sceneId,sceneId,expected,expected,sceneId,expected,expected,nextVersion,nextVersion+1),
  db.prepare("DELETE FROM pinoria_world_write_assertions WHERE write_token=?").bind(token)
 ];
 const audit=new AuditRepository(db);
 function layerAudit(action:string,id:string,payload:Record<string,unknown>){return audit.prepareAppend(createAuditEvent(context,action,"pinoria_world_scene_layer",parseCanonicalId<"pinoria_world_scene_layer">(id),{sceneId,...payload},undefined,at));}
 for(const id of command.deletedLayerIds){
  writes.push(db.prepare("DELETE FROM pinoria_world_scene_layers WHERE id=? AND scene_id=? AND layer_kind='MEDIA'").bind(id,sceneId),layerAudit("PINORIA_WORLD_LAYER_DELETED",id,{expectedVersion:byId.get(id)!.version}));
 }
 for(const l of command.layers){
  const id=l.id??createCanonicalId<"pinoria_world_scene_layer">();result.layerIds.push(id);
  if(l.kind==="CHARACTER"){
   writes.push(db.prepare("UPDATE pinoria_world_scene_layers SET position_x=?,position_y=?,scale=?,z_index=?,metadata_json=json_set(metadata_json,'$.rotationDegrees',?),updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND scene_id=? AND layer_kind='CHARACTER'").bind(l.positionX,l.positionY,l.scale,l.zIndex,l.rotationDegrees,at,token,id,sceneId),layerAudit("PINORIA_WORLD_LAYER_UPDATED",id,{layerKind:l.kind,zIndex:l.zIndex}));
  }else if(l.id){
   writes.push(db.prepare("UPDATE pinoria_world_scene_layers SET display_name=?,media_type=?,asset_key=?,poster_asset_key=?,position_x=?,position_y=?,scale=?,z_index=?,enabled=?,metadata_json=json_set(metadata_json,'$.rotationDegrees',?),updated_at=?,last_write_token=?,version=version+1 WHERE id=? AND scene_id=? AND layer_kind='MEDIA'").bind(l.displayName,l.mediaType,l.assetKey,l.posterAssetKey,l.positionX,l.positionY,l.scale,l.zIndex,l.enabled?1:0,l.rotationDegrees,at,token,id,sceneId),layerAudit("PINORIA_WORLD_LAYER_UPDATED",id,{layerKind:l.kind,zIndex:l.zIndex}));
  }else{
   writes.push(db.prepare("INSERT INTO pinoria_world_scene_layers(id,scene_id,layer_key,display_name,layer_kind,media_type,asset_key,poster_asset_key,position_x,position_y,scale,z_index,anchor,enabled,metadata_json,created_at,updated_at,last_write_token,version) VALUES(?,?,?,?,'MEDIA',?,?,?,?,?,?,?,'CENTER',?,?, ?,?,?,1)").bind(id,sceneId,l.key,l.displayName,l.mediaType,l.assetKey,l.posterAssetKey,l.positionX,l.positionY,l.scale,l.zIndex,l.enabled?1:0,JSON.stringify({rotationDegrees:l.rotationDegrees}),at,at,token),layerAudit("PINORIA_WORLD_LAYER_CREATED",id,{layerKind:l.kind,zIndex:l.zIndex}));
  }
 }
 writes.push(db.prepare("INSERT INTO pinoria_world_scene_save_receipts(key_hash,request_fingerprint,scene_id,actor_user_id,result_json,created_at) VALUES(?,?,?,?,?,?)").bind(keyHash,fingerprint,sceneId,actor,JSON.stringify(result),at),audit.prepareAppend(createAuditEvent(context,"PINORIA_WORLD_SCENE_SAVED","pinoria_world_scene",parseCanonicalId<"pinoria_world_scene">(sceneId),{expectedVersion:command.expectedVersion,nextVersion,layerIds:result.layerIds,deletedLayerIds:command.deletedLayerIds},undefined,at)));
 try{await db.batch(writes);}catch(error){
  const raced=await replay();if(raced)return raced;
  if(String(error).includes("PINORIA_WORLD_STALE"))stale();
  if(String(error).includes("UNIQUE constraint failed: pinoria_world_scene_layers.scene_id"))conflict("Layer key already exists");
  throw error;
 }
 return result;
}
