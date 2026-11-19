/** PAP-2153 / PAP-8: atomic Avatar World commands. Not mounted; transport must authorize scoped actor first. */
import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {prepareAvatarWorldScopeGuard,resolveAvatarWorldLearner,type AvatarWorldSubject} from "./world-avatar-learner-eligibility";
type Grant={kind:"grant";worldId:CanonicalId<"pinoria_world">;expectedVersion:number;label:string};
type InstanceCommand={instanceId:CanonicalId<"pinoria_world_instance">;expectedVersion:number}&(
 {kind:"live"}|{kind:"scene";sceneId:CanonicalId<"pinoria_world_scene">;accessible:boolean}|{kind:"layer";layerId:CanonicalId<"pinoria_world_scene_layer">;unlocked:boolean});
export type AvatarWorldCommand=Grant|InstanceCommand;
function conflict():never{throw new DomainError({code:ErrorCode.Conflict,message:"World state changed or command is not admissible; refresh",category:"conflict",httpStatus:409})}
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid World command",category:"validation",httpStatus:400})}
const scope="pinoria.world.avatar.command";
type Receipt={instanceId:CanonicalId<"pinoria_world_instance">;version:number};
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,"0")).join("")}
async function reattest(db:D1Database,subject:AvatarWorldSubject){
 const current=await resolveAvatarWorldLearner(db,subject.selfId,subject.centerId);
 if(current.personId!==subject.personId||current.studentProfileId!==subject.studentProfileId||current.selfVersion!==subject.selfVersion||current.affiliationVersion!==subject.affiliationVersion)conflict();
}
/** Called only AFTER actor/Center permission admission. Subject proof is repeated in transaction.
 * Receipt is durable commit acknowledgement; client must separately fetch a scoped authoritative readback.
 */
export async function executeAvatarWorldCommand(db:D1Database,context:RequestContext,subject:AvatarWorldSubject,command:AvatarWorldCommand,idempotencyKey:string,clock=()=>new Date()){
 const actor=context.actor;
 if(actor?.actorType!=="user"||actor.support?.mode==="VIEW")throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"World command requires authorized user",category:"forbidden",httpStatus:403});
 const user=actor.actorId,at=clock().toISOString(),token=createCanonicalId<"pinoria_world_write_token">();
 const grant=command.kind==="grant";
 if(!Number.isSafeInteger(command.expectedVersion)||command.expectedVersion<1||command.expectedVersion>=Number.MAX_SAFE_INTEGER-1)invalid();
  const key=idempotencyKey?.trim();if(!key||key.length>200)invalid();
 const body=command.kind==="grant"?[command.kind,command.worldId,command.expectedVersion,command.label.trim()]:command.kind==="live"?[command.kind,command.instanceId,command.expectedVersion]:command.kind==="scene"?[command.kind,command.instanceId,command.expectedVersion,command.sceneId,command.accessible]:[command.kind,command.instanceId,command.expectedVersion,command.layerId,command.unlocked];
 const keyHash=await hash(key),fingerprint=await hash(JSON.stringify([user,subject.selfId,subject.centerId,subject.personId,subject.studentProfileId,body]));
 async function replay():Promise<Receipt|null>{
  await reattest(db,subject);
  const r=await db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(scope,keyHash).first<{request_fingerprint:string;result_json:string}>();
  if(!r)return null;if(r.request_fingerprint!==fingerprint)conflict();
  await reattest(db,subject);
  return JSON.parse(r.result_json) as Receipt;
 }
 const replayed=await replay();if(replayed)return replayed;
 const instanceId=grant?createCanonicalId<"pinoria_world_instance">():command.instanceId;
 const [check,clear]=prepareAvatarWorldScopeGuard(db,subject,grant?{kind:"grant",worldId:command.worldId,expectedVersion:command.expectedVersion}:{kind:"configure",instanceId,expectedVersion:command.expectedVersion},token);
 const statements:D1PreparedStatement[]=[check];
 const version=grant?1:command.expectedVersion+1;
 if(grant){
  const label=command.label.trim();if(!label||label.length>180)invalid();
  statements.push(db.prepare("INSERT INTO pinoria_world_instances(id,student_profile_id,world_id,display_label,status,metadata_json,granted_by_user_id,granted_at,created_at,updated_at,version) VALUES(?,?,?,?,'INACTIVE','{}',?,?,?,?,1)").bind(instanceId,subject.studentProfileId,command.worldId,label,user,at,at,at));
  statements.push(db.prepare("INSERT INTO pinoria_world_instance_scene_states(world_instance_id,scene_id,accessible,updated_by_user_id,updated_at) SELECT ?,id,0,?,? FROM pinoria_world_scenes WHERE world_id=?").bind(instanceId,user,at,command.worldId));
 }else{
  // Assert target membership/status inside the same batch before changing access.
  // CHECK(expected_version>0) makes a false predicate abort the entire transaction.
  if(command.kind==="scene"||command.kind==="layer"){
   const scene=command.kind==="scene";
   const predicate=scene?
    "EXISTS(SELECT 1 FROM pinoria_world_scenes s JOIN pinoria_world_instances wi ON wi.world_id=s.world_id WHERE wi.id=? AND s.id=? AND (s.status='ACTIVE' OR ?=0))":
    "EXISTS(SELECT 1 FROM pinoria_world_scene_layers l JOIN pinoria_world_scenes s ON s.id=l.scene_id JOIN pinoria_world_instances wi ON wi.world_id=s.world_id LEFT JOIN pinoria_world_instance_scene_states st ON st.world_instance_id=wi.id AND st.scene_id=s.id WHERE wi.id=? AND l.id=? AND l.layer_kind='MEDIA' AND (?=0 OR (l.enabled=1 AND s.status='ACTIVE' AND st.accessible=1)))";
   const t=createCanonicalId<"pinoria_world_write_token">();
   statements.push(db.prepare("INSERT INTO pinoria_world_write_assertions(write_token,subject_kind,subject_id,expected_version) SELECT ?,'INSTANCE_ACTIVE',?,CASE WHEN "+predicate+" THEN ? ELSE 0 END").bind(t,instanceId,instanceId,scene?command.sceneId:command.layerId,scene?Number(command.accessible):Number(command.unlocked),command.expectedVersion),
    db.prepare("DELETE FROM pinoria_world_write_assertions WHERE write_token=?").bind(t));
  }
  if(command.kind==="live"){
   const liveToken=createCanonicalId<"pinoria_world_write_token">();
   statements.push(db.prepare("INSERT INTO pinoria_world_write_assertions(write_token,subject_kind,subject_id,expected_version) SELECT ?,'INSTANCE_ACTIVE',?,CASE WHEN EXISTS(SELECT 1 FROM pinoria_world_instances wi JOIN pinoria_worlds w ON w.id=wi.world_id WHERE wi.id=? AND w.status='ACTIVE') THEN ? ELSE 0 END").bind(liveToken,instanceId,instanceId,command.expectedVersion),db.prepare("DELETE FROM pinoria_world_write_assertions WHERE write_token=?").bind(liveToken));
   statements.push(db.prepare("UPDATE pinoria_world_instances SET status='INACTIVE',updated_at=?,version=version+1 WHERE student_profile_id=? AND status='LIVE' AND id<>?").bind(at,subject.studentProfileId,instanceId));
  }else if(command.kind==="scene"){
   if(typeof command.accessible!=="boolean")invalid();
   statements.push(db.prepare("INSERT INTO pinoria_world_instance_scene_states(world_instance_id,scene_id,accessible,updated_by_user_id,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(world_instance_id,scene_id) DO UPDATE SET accessible=excluded.accessible,updated_by_user_id=excluded.updated_by_user_id,updated_at=excluded.updated_at").bind(instanceId,command.sceneId,Number(command.accessible),user,at));
   if(!command.accessible)statements.push(db.prepare("DELETE FROM pinoria_world_instance_layer_unlocks WHERE world_instance_id=? AND layer_id IN (SELECT id FROM pinoria_world_scene_layers WHERE scene_id=? AND layer_kind='MEDIA')").bind(instanceId,command.sceneId));
  }else{
   if(typeof command.unlocked!=="boolean")invalid();
   statements.push(command.unlocked?db.prepare("INSERT OR IGNORE INTO pinoria_world_instance_layer_unlocks(world_instance_id,layer_id,unlocked_by_user_id,unlocked_at) VALUES(?,?,?,?)").bind(instanceId,command.layerId,user,at):db.prepare("DELETE FROM pinoria_world_instance_layer_unlocks WHERE world_instance_id=? AND layer_id=?").bind(instanceId,command.layerId));
  }
  statements.push(db.prepare("UPDATE pinoria_world_instances SET status=CASE WHEN ?=1 THEN 'LIVE' ELSE status END,updated_at=?,version=version+1 WHERE id=? AND student_profile_id=? AND version=? AND status<>'REVOKED'").bind(Number(command.kind==="live"),at,instanceId,subject.studentProfileId,command.expectedVersion));
 }
 statements.push(clear,new AuditRepository(db).prepareAppend(createAuditEvent(context,"PINORIA_WORLD_AVATAR_"+command.kind.toUpperCase(),"pinoria_world_instance",instanceId,{selfId:subject.selfId,centerId:subject.centerId,studentProfileId:subject.studentProfileId,command,nextVersion:version},undefined,at)));
  const result:Receipt={instanceId,version};
 statements.push(db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)").bind(createCanonicalId<"command_receipt">(),scope,keyHash,fingerprint,instanceId,JSON.stringify(result),at));
 try{await db.batch(statements)}catch(e){const raced=await replay();if(raced)return raced;if(/PINORIA_WORLD_STALE|CHECK constraint failed|UNIQUE constraint failed|PINORIA_WORLD_.*MISMATCH/i.test(String(e)))conflict();throw e;}
 await reattest(db,subject);return result;
}
