// PAP-2029 Core PLS provider / PAP-2431 Reception; read-only dependency: PAP-2425 Staff Mission.
// Unmounted candidate adapter. The Staff Mission event, audit and these statements belong in one atomic batch.
import type {RequestContext} from "../../../app/request-context";
import {isCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

export interface CandidateStaffTrainingPlsSource {
 readonly eventId:CanonicalId<"person_pls_event">;
 readonly transitionEventId:CanonicalId<"staff_mission_event">;
 readonly assignmentId:CanonicalId<"staff_mission_assignment">;
 readonly personId:CanonicalId<"person">;
 readonly centerId:CanonicalId<"center">;
 readonly kind:"STAFF_TRAINING"|"STAFF_TRAINING_REOPEN";
}
interface AssignmentMission {
 assignment_mission_version:number;
 mission_code_snapshot:string;
 mission_name_snapshot:string;
 pls_value_snapshot:number;
}
const fail=():never=>{throw new Error("PERSON_PLS_SOURCE_INVALID");};
const auditJoin=(eventAlias:string,auditAlias:string,action:string,joinType:"JOIN"|"LEFT JOIN"="JOIN")=>
 joinType+" audit_events "+auditAlias+" ON "+auditAlias+".actor_type='user'"+
 " AND "+auditAlias+".actor_id="+eventAlias+".actor_user_id"+
 " AND "+auditAlias+".action='"+action+"'"+
 " AND "+auditAlias+".outcome='succeeded'"+
 " AND "+auditAlias+".subject_type='staff_mission_assignment'"+
 " AND "+auditAlias+".subject_id=a.id"+
 " AND "+auditAlias+".occurred_at="+eventAlias+".occurred_at"+
 " AND json_extract("+auditAlias+".payload_json,'$.eventId')="+eventAlias+".id"+
 " AND json_extract("+auditAlias+".payload_json,'$.centerId')=a.center_id"+
 " AND json_extract("+auditAlias+".payload_json,'$.staffMemberId')=a.staff_member_id"+
 " AND json_extract("+auditAlias+".payload_json,'$.version')="+eventAlias+".version"+
 " AND json_extract("+auditAlias+".payload_json,'$.reason') IS "+eventAlias+".reason";
function assertSource(db:D1Database,sourceSql:string,params:readonly unknown[]):D1PreparedStatement{
 return db.prepare("WITH source AS ("+sourceSql+")"+
  " SELECT CASE WHEN (SELECT COUNT(*) FROM source)=1 THEN 1 ELSE json_extract('!','$') END").bind(...params);
}
function appendSource(db:D1Database,eventId:CanonicalId<"person_pls_event">,kind:"STAFF_TRAINING"|"STAFF_TRAINING_REVERSAL",
 sourceSql:string,params:readonly unknown[]):D1PreparedStatement{
 const eligible=kind==="STAFF_TRAINING"
  ?"eligible_first_completion=1 AND delta>0 AND reversal_of IS NULL"
  :"eligible_reversal=1 AND delta<0 AND reversal_of IS NOT NULL";
 return db.prepare("WITH source AS ("+sourceSql+")"+
  " INSERT INTO candidate_person_pls_events(id,person_id,center_id,actor_ref,source_kind,source_id,delta,reversal_of,occurred_at)"+
  " SELECT ?,person_id,center_id,actor_ref,?,source_id,delta,reversal_of,occurred_at FROM source WHERE "+eligible)
  .bind(...params,eventId,kind);
}
export async function prepareCandidateStaffTrainingPlsSource(
 db:D1Database,context:RequestContext,input:CandidateStaffTrainingPlsSource,
):Promise<D1PreparedStatement[]>{
 const actor=context.actor;
 if(actor?.actorType!=="user"||actor.support||
   ![context.requestId,actor.actorId,input.eventId,input.transitionEventId,input.assignmentId,input.personId,input.centerId].every(isCanonicalId)||
   (input.kind!=="STAFF_TRAINING"&&input.kind!=="STAFF_TRAINING_REOPEN"))return fail();
 const actorId=actor.actorId;
 const assignmentQuery=[
  "SELECT a.mission_version assignment_mission_version,a.pls_value_snapshot,a.mission_code_snapshot,a.mission_name_snapshot",
  "FROM staff_mission_assignment_candidates a",
  "WHERE a.id=? AND a.person_id=? AND a.center_id=?",
 ].join(" ");
 const assignmentParams=[input.assignmentId,input.personId,input.centerId];
 if(input.kind==="STAFF_TRAINING"){
  const mission=await db.prepare(assignmentQuery).bind(...assignmentParams).first<AssignmentMission>();
  if(!mission||!Number.isSafeInteger(mission.assignment_mission_version)||mission.assignment_mission_version<1||
    typeof mission.mission_code_snapshot!=="string"||!mission.mission_code_snapshot.trim()||
    typeof mission.mission_name_snapshot!=="string"||!mission.mission_name_snapshot.trim()||
    !Number.isSafeInteger(mission.pls_value_snapshot)||mission.pls_value_snapshot<0)return fail();
  const sourceSql=[
   "SELECT e.id source_id,a.person_id,a.center_id,e.actor_user_id actor_ref,",
   "a.pls_value_snapshot delta,NULL reversal_of,e.occurred_at,",
   "NOT EXISTS(SELECT 1 FROM staff_mission_assignment_candidate_events prior",
   " WHERE prior.assignment_id=a.id AND prior.action='COMPLETE' AND prior.version<e.version) eligible_first_completion",
   "FROM staff_mission_assignment_candidate_events e",
   "JOIN staff_mission_assignment_candidates a ON a.id=e.assignment_id",
   auditJoin("e","completion_audit","learning.staff_mission_complete"),
   "WHERE completion_audit.request_id=? AND completion_audit.environment=?",
   "AND e.id=? AND e.assignment_id=? AND a.id=? AND a.person_id=? AND a.center_id=?",
   "AND e.actor_user_id=? AND e.action='COMPLETE' AND e.source='BO'",
   "AND e.status_before='ASSIGNED' AND e.status_after='COMPLETED' AND e.reason IS NULL",
   "AND typeof(a.pls_value_snapshot)='integer' AND a.pls_value_snapshot>=0 AND a.pls_value_snapshot=?",
   "AND NOT EXISTS(SELECT 1 FROM candidate_person_pls_events p",
   " WHERE p.source_kind='STAFF_TRAINING' AND p.source_id=e.id)",
  ].join(" ");
  const params=[context.requestId,context.environment,input.transitionEventId,input.assignmentId,
   input.assignmentId,input.personId,input.centerId,actorId,mission.pls_value_snapshot];
  const assertion=assertSource(db,sourceSql,params);
  // A later COMPLETE is audited but cannot infer another reward.
  return [assertion,appendSource(db,input.eventId,"STAFF_TRAINING",sourceSql,params)];
 }
 const sourceSql=[
  "SELECT r.id source_id,a.person_id,a.center_id,r.actor_user_id actor_ref,",
  "CASE WHEN award.id IS NULL THEN 0 ELSE -award.delta END delta,",
  "award.id reversal_of,r.occurred_at,",
  "CASE WHEN award.id IS NOT NULL AND prior_reversal.id IS NULL THEN 1 ELSE 0 END eligible_reversal,",
  "award.id award_id",
  "FROM staff_mission_assignment_candidate_events r",
  "JOIN staff_mission_assignment_candidates a ON a.id=r.assignment_id",
  "JOIN staff_mission_assignment_candidate_events c ON c.assignment_id=a.id AND c.version=r.version-1",
  "JOIN staff_mission_assignment_candidate_events first_complete ON first_complete.assignment_id=a.id",
  " AND first_complete.version=(SELECT MIN(x.version) FROM staff_mission_assignment_candidate_events x",
  " WHERE x.assignment_id=a.id AND x.action='COMPLETE')",
  " AND first_complete.action='COMPLETE'",
  "LEFT JOIN candidate_person_pls_events award ON award.source_kind='STAFF_TRAINING' AND award.source_id=first_complete.id",
  "LEFT JOIN candidate_person_pls_events prior_reversal ON prior_reversal.source_kind='STAFF_TRAINING_REVERSAL'",
  " AND prior_reversal.reversal_of=award.id",
  "LEFT JOIN staff_mission_assignment_candidate_events prior_reopen",
  " ON prior_reopen.id=prior_reversal.source_id AND prior_reopen.assignment_id=a.id",
  " AND prior_reopen.action='REOPEN' AND prior_reopen.source='BO'",
  " AND prior_reopen.status_before='COMPLETED' AND prior_reopen.status_after='ASSIGNED'",
  auditJoin("r","reopen_audit","learning.staff_mission_reopen"),
  auditJoin("c","previous_complete_audit","learning.staff_mission_complete"),
  auditJoin("first_complete","original_complete_audit","learning.staff_mission_complete"),
  auditJoin("prior_reopen","prior_reopen_audit","learning.staff_mission_reopen","LEFT JOIN"),
  "WHERE reopen_audit.request_id=? AND reopen_audit.environment=?",
  "AND previous_complete_audit.environment=? AND original_complete_audit.environment=?",
  "AND r.id=? AND r.assignment_id=? AND a.id=? AND a.person_id=? AND a.center_id=? AND r.actor_user_id=?",
  "AND r.action='REOPEN' AND r.source='BO' AND r.status_before='COMPLETED' AND r.status_after='ASSIGNED'",
  "AND length(trim(r.reason)) BETWEEN 10 AND 500",
  "AND c.action='COMPLETE' AND c.source='BO' AND c.status_before='ASSIGNED' AND c.status_after='COMPLETED' AND c.reason IS NULL",
  "AND first_complete.source='BO' AND first_complete.status_before='ASSIGNED' AND first_complete.status_after='COMPLETED' AND first_complete.reason IS NULL",
  "AND ((award.id IS NOT NULL AND award.person_id=a.person_id AND award.center_id=a.center_id",
  " AND award.actor_ref=first_complete.actor_user_id AND award.delta>0 AND award.reversal_of IS NULL)",
  " OR (award.id IS NULL AND typeof(a.pls_value_snapshot)='integer' AND a.pls_value_snapshot=0))",
  "AND (prior_reversal.id IS NULL OR (prior_reversal.person_id=a.person_id AND prior_reversal.center_id=a.center_id",
  " AND prior_reversal.delta=-award.delta AND prior_reversal.actor_ref=prior_reopen.actor_user_id",
  " AND prior_reversal.source_id=prior_reopen.id AND prior_reopen_audit.id IS NOT NULL",
  " AND prior_reopen_audit.environment=?))",
 ].join(" ");
 const params=[context.requestId,context.environment,context.environment,context.environment,
  input.transitionEventId,input.assignmentId,input.assignmentId,input.personId,input.centerId,actorId,context.environment];
 const assertion=assertSource(db,sourceSql,params);
 // Exact one-time compensation for the first award; later REOPENs are lifecycle-only after that debit.
 return [assertion,appendSource(db,input.eventId,"STAFF_TRAINING_REVERSAL",sourceSql,params)];
}
