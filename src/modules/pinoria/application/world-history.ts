/** PAP-2165 / PAP-8: bounded HO history. Caller must authorize Founder HO + World view. */
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {verifiedWorldActorNames} from "./world-audit-projection";
const actions=["PINORIA_WORLD_CREATED","PINORIA_WORLD_UPDATED","PINORIA_WORLD_SCENE_CREATED","PINORIA_WORLD_SCENE_UPDATED","PINORIA_WORLD_SCENE_SAVED","PINORIA_WORLD_SCENE_DELETED","PINORIA_WORLD_LAYER_CREATED","PINORIA_WORLD_LAYER_UPDATED","PINORIA_WORLD_LAYER_DELETED"] as const;
/** Never return raw payloads, actor IDs, request IDs or unrelated instance/student activity. */
export const worldHistorySql = [
 "WITH known_scenes AS (SELECT id FROM pinoria_world_scenes WHERE world_id=?",
 "UNION SELECT subject_id FROM audit_events WHERE subject_type='pinoria_world_scene' AND outcome='succeeded' AND action IN ('PINORIA_WORLD_SCENE_CREATED','PINORIA_WORLD_SCENE_DELETED') AND json_extract(payload_json,'$.worldId')=?),",
 "known_layers AS (SELECT id FROM pinoria_world_scene_layers WHERE scene_id IN (SELECT id FROM known_scenes)",
 "UNION SELECT subject_id FROM audit_events WHERE subject_type='pinoria_world_scene_layer' AND outcome='succeeded' AND action IN ('PINORIA_WORLD_LAYER_CREATED','PINORIA_WORLD_LAYER_UPDATED','PINORIA_WORLD_LAYER_DELETED') AND json_extract(payload_json,'$.sceneId') IN (SELECT id FROM known_scenes))",
 "SELECT a.id,a.occurred_at AS occurredAt,a.action,a.subject_type AS subjectType,CASE WHEN a.actor_type='user' THEN a.actor_id ELSE NULL END AS actorId,a.actor_type AS actorType FROM audit_events a",
 "WHERE a.outcome='succeeded' AND a.action IN ("+actions.map(()=>"?").join(",")+")",
 "AND ((a.subject_type='pinoria_world' AND a.subject_id=?) OR (a.subject_type='pinoria_world_scene' AND a.subject_id IN (SELECT id FROM known_scenes)) OR (a.subject_type='pinoria_world_scene_layer' AND a.subject_id IN (SELECT id FROM known_layers)))",
 "ORDER BY a.occurred_at DESC,a.id DESC LIMIT 101"
].join(" ");
export async function readHoWorldHistory(db:D1Database,worldId:string){
 const exists=await db.prepare("SELECT id FROM pinoria_worlds WHERE id=?").bind(worldId).first();
 if(!exists)throw new DomainError({code:ErrorCode.NotFound,message:"World not found",category:"not_found",httpStatus:404});
 const rows=(await db.prepare(worldHistorySql).bind(worldId,worldId,...actions,worldId).all<{id:string;occurredAt:string;action:string;subjectType:string;actorId:string|null;actorType:string}>()).results;
 const visible=rows.slice(0,100);
 const names=await verifiedWorldActorNames(db,[...new Set(visible.flatMap(r=>r.actorId?[r.actorId]:[]))]);
 return {events:visible.map(r=>({id:r.id,occurredAt:r.occurredAt,action:r.action,subjectType:r.subjectType,actorName:r.actorId?names.get(r.actorId)??null:null})),truncated:rows.length>100};
}
