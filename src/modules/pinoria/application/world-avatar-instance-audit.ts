/** PAP-2153: audit fields for authorized selected-Center World instances only. */
import {verifiedWorldActorNames} from "./world-audit-projection";
type Row={id:string;version:number;createdAt:string;updatedAt:string;creator:string;updater:string|null};
export async function projectAvatarInstanceAudit<T extends {id:string;version:number}>(db:D1Database,studentProfileId:string,instances:readonly T[]){
 const rows=new Map<string,Row>();
 for(let i=0;i<instances.length;i+=40){
  const ids=instances.slice(i,i+40).map(x=>x.id);
  const found=await db.prepare(`SELECT w.id,w.version,w.created_at createdAt,w.updated_at updatedAt,w.granted_by_user_id creator,
 CASE WHEN w.version=1 THEN w.granted_by_user_id ELSE
 (SELECT CASE WHEN COUNT(*)=1 THEN MAX(a.actor_id) ELSE NULL END FROM audit_events a WHERE a.subject_type='pinoria_world_instance' AND a.subject_id=w.id
 AND a.outcome='succeeded' AND a.actor_type='user' AND a.occurred_at=w.updated_at
 AND a.action IN ('PINORIA_WORLD_AVATAR_GRANT','PINORIA_WORLD_AVATAR_LIVE','PINORIA_WORLD_AVATAR_SCENE','PINORIA_WORLD_AVATAR_LAYER')
 AND json_extract(a.payload_json,'$.nextVersion')=w.version
 AND json_extract(a.payload_json,'$.studentProfileId')=w.student_profile_id) END updater
 FROM pinoria_world_instances w WHERE w.student_profile_id=? AND w.id IN (${ids.map(()=>"?").join(",")})`).bind(studentProfileId,...ids).all<Row>();
  for(const r of found.results)rows.set(r.id,r);
 }
 const actors=[...new Set([...rows.values()].flatMap(r=>[r.creator,r.updater]).filter((v):v is string=>!!v))];
 const names=await verifiedWorldActorNames(db,actors);
 return instances.map(i=>{const r=rows.get(i.id);if(!r||r.version!==i.version)throw Error("World audit version changed");return {...i,createdAt:r.createdAt,updatedAt:r.updatedAt,createdByUser:names.get(r.creator)??null,updatedByUser:r.updater?names.get(r.updater)??null:null};});
}
