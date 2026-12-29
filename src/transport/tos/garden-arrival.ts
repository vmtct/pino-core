import type {RequestContext} from "../../app/request-context";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import {resolveAvatarWorldLearner} from "../../modules/pinoria/application/world-avatar-learner-eligibility";
import {executeGardenLifecycle} from "../../modules/pinoria/application/pinoria-garden-lifecycle";

// Internal post-commit only. Never accept a projection, quantity or clock from the client.
export async function settleGardenVisit(db:D1Database,ctx:RequestContext,visit:string,center:string){
  const actor=ctx.actor;
  if(ctx.environment!=="staging"||actor?.actorType!=="user"||actor.support)return;
  const rows=await db.prepare(`SELECT v.student_profile_id,v.created_at,v.checked_in_at,
    g.self_id,g.version,i.id,i.version AS worldVersion
    FROM student_visits v JOIN pinoria_world_instances i ON i.student_profile_id=v.student_profile_id
    JOIN pinoria_garden_instances g ON g.world_instance_id=i.id
    JOIN pinoria_garden_templates t ON t.world_id=i.world_id AND t.status='ACTIVE'
    WHERE v.id=? AND v.center_id=? AND v.recorded_by_user_id=? AND i.status='LIVE'
      AND v.corrected_at IS NULL AND v.checked_out_at IS NULL LIMIT 2`)
    .bind(visit,center,actor.actorId).all<{student_profile_id:string;created_at:string;checked_in_at:string;
      self_id:string;version:number;id:string;worldVersion:number}>();
  if(rows.results.length!==1)return;
  const r=rows.results[0]!;
  const arrivalMs=Math.min(Date.parse(r.checked_in_at),Date.parse(r.created_at));
  if(!Number.isSafeInteger(arrivalMs)||arrivalMs<0||arrivalMs>Date.now())return;
  const subject=await resolveAvatarWorldLearner(db,parseCanonicalId<"pinoria_self">(r.self_id),parseCanonicalId<"center">(center));
  if(subject.studentProfileId!==r.student_profile_id)return;
  return executeGardenLifecycle(db,ctx,subject,{
    world:parseCanonicalId<"pinoria_world_instance">(r.id),worldVersion:r.worldVersion,version:r.version,
    kind:"arrival",visit,key:"visit:"+visit,reason:"Sky Garden attendance"
  },()=>Promise.resolve({actorId:actor.actorId,centerId:center,selfId:r.self_id,surface:"PRESENCE",role:"PA",activity:false,visit,arrivalMs}));
}
export function scheduleGardenVisit(db:D1Database,ctx:RequestContext,visit:string,center:string,
  waitUntil?: (task:Promise<void>)=>void){
  if(!waitUntil||ctx.environment!=="staging")return;
  const task=settleGardenVisit(db,ctx,visit,center).then(()=>{},()=>{console.warn("GARDEN_ARRIVAL_FAILED",ctx.requestId)});
  try{waitUntil(task)}catch{console.warn("GARDEN_SCHEDULING_FAILED",ctx.requestId)}
}
