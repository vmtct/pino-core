import roadmap from "./J02-C1-R6.staging.json";
/** PAP-1494 / PAP-1491 SPEC-UNLOCK, approved PAP-1783.
 * Internal read-only adapter. Caller MUST already prove the staff, roster,
 * Center and actual occurrence Path/date. This is NOT a route or write permit.
 * Assignment/Diary must retain their own independent Mission prerequisite
 * and authorization checks and re-read this policy before each new link.
 */
import {isCanonicalId} from "../../../platform/ids/canonical-id";
import {projectSpecialtyMissionAvailability,type SpecialtyMissionLockReason} from "../domain/specialty-mission-availability";

export interface VerifiedSpecialtyOccurrenceScope {
  centerId:string;studentId:string;pathProgramId:string;localDate:string;
}
export type SubscriptionResolution = "UNIQUE"|"NONE"|"AMBIGUOUS";
export interface SubscriptionSpecialtyMissionGate {
  missionId:string;
  subscriptionResolution:SubscriptionResolution;
  specialtyAvailable:boolean;
  lockReasons:SpecialtyMissionLockReason[];
}
interface EvidenceRow {
  mission_id:string;code:string;name:string;level:number;
  subscription_count:number;specialty_id:string|null;grant_start:string|null;
  prerequisite_id:string|null;prerequisite_completed:number;
}
const validDate=(date:string)=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&
  Number.isFinite(Date.parse(date+"T12:00:00Z"))&&new Date(date+"T12:00:00Z").toISOString().slice(0,10)===date;

// One statement, one read snapshot; no cross-subscription OR and no SQL writes.
// The active-subscription count is independent of whether a grant exists.
// Retain an unlinked active/READY mission (it is locked, not hidden).
const evidenceSql = [
 "WITH scope AS (SELECT ? center_id, ? student_id, ? path_id, ? local_date),",
 "eligible_subs AS (SELECT s.id FROM subscriptions s CROSS JOIN scope q",
 " JOIN centers c ON c.id=s.center_id AND c.status='active'",
 " JOIN student_profile_identity_view sp ON sp.id=s.student_profile_id AND sp.status='ACTIVE'",
 " WHERE s.center_id=q.center_id AND s.student_profile_id=q.student_id AND s.path_program_id=q.path_id",
 " AND s.lifecycle='ACTIVE' AND s.service_starts_on<=q.local_date",
 " AND (s.contractual_ends_on IS NULL OR s.contractual_ends_on>=q.local_date)",
 " AND EXISTS (SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=s.student_profile_id AND a.center_id=s.center_id)),",
 "sub_count AS (SELECT COUNT(*) n FROM eligible_subs),",
 "singleton AS (SELECT id FROM eligible_subs WHERE (SELECT n FROM sub_count)=1)",
 " SELECT m.id mission_id,m.code,m.name,m.level,(SELECT n FROM sub_count) subscription_count,",
 " v2.id specialty_id,g.effective_from_local_date grant_start,pr.prerequisite_specialty_id prerequisite_id,",
 " CASE WHEN pre.id IS NOT NULL AND pg.completed=1 AND pg.effective_from_local_date<=q.local_date",
 " AND date(pg.completed_at,'+7 hours')<=q.local_date THEN 1 ELSE 0 END prerequisite_completed",
 " FROM learning_missions m CROSS JOIN scope q",
 " LEFT JOIN (learning_specialty_v2_mission_links ml JOIN learning_specialties_v2 v2",
 " ON v2.id=ml.specialty_id AND v2.status='ACTIVE')",
 " ON ml.mission_id=m.id AND v2.path_program_id=m.path_program_id",
 " LEFT JOIN subscription_specialty_grants g ON g.specialty_id=v2.id AND g.subscription_id=(SELECT id FROM singleton)",
 " LEFT JOIN learning_specialty_v2_prerequisites pr ON pr.specialty_id=v2.id",
 " LEFT JOIN learning_specialties_v2 pre ON pre.id=pr.prerequisite_specialty_id",
 " AND pre.status='ACTIVE' AND pre.path_program_id=q.path_id",
 " LEFT JOIN subscription_specialty_grants pg ON pg.specialty_id=pre.id AND pg.subscription_id=(SELECT id FROM singleton)",
 " WHERE m.id IN (SELECT value FROM json_each(?)) AND m.path_program_id=q.path_id",
 " AND m.status='ACTIVE' AND m.reconciliation_status='READY' AND (m.category IS NULL OR m.category='PINO Afterschool') ORDER BY m.id,v2.id,pr.prerequisite_specialty_id",
].join(" ");

async function readEvidence(
 db:D1Database,scope:VerifiedSpecialtyOccurrenceScope,missionIds:readonly string[],
):Promise<EvidenceRow[]>{
 if(![scope.centerId,scope.studentId,scope.pathProgramId].every(isCanonicalId)||!validDate(scope.localDate)||
    missionIds.length>100||!missionIds.every(isCanonicalId)||new Set(missionIds).size!==missionIds.length)
  throw new TypeError("PAP-1494 verified scope and unique bounded Mission IDs required");
 if(!missionIds.length)return [];
 const result=await db.prepare(evidenceSql).bind(scope.centerId,scope.studentId,scope.pathProgramId,
  scope.localDate,JSON.stringify(missionIds)).all<EvidenceRow>();
 return result.results;
}
function projectGates(scope:VerifiedSpecialtyOccurrenceScope,missionIds:readonly string[],rows:readonly EvidenceRow[]):SubscriptionSpecialtyMissionGate[]{
 const byMission=new Map<string,EvidenceRow[]>();
 for(const row of rows){
  if(!byMission.has(row.mission_id))byMission.set(row.mission_id,[]);
  byMission.get(row.mission_id)!.push(row);
 }
 const output:SubscriptionSpecialtyMissionGate[]=[];
 for(const id of missionIds){
  const rows=byMission.get(id),first=rows?.[0];
  // Wrong-Path, inactive, missing or unreconciled definitions are never exposed.
  // Writer consumers must deny an absent gate; it is not a successful result.
  if(!rows||!first)continue;
  if(!Number.isSafeInteger(first.subscription_count)||first.subscription_count<0||
    rows.some(r=>r.subscription_count!==first.subscription_count))
   throw new TypeError("PAP-1494 invalid Subscription evidence");
  const resolution=first.subscription_count===1?"UNIQUE":first.subscription_count===0?"NONE":"AMBIGUOUS";
  if(resolution!=="UNIQUE"){
   output.push({missionId:id,subscriptionResolution:resolution,specialtyAvailable:false,
    lockReasons:[{code:"NO_EFFECTIVE_SPECIALTY_GRANT"}]});
   continue;
  }
  const grants=new Map<string,{specialtyId:string;startDate:string}>();
  const prereqs=new Map<string,string[]>();
  const completed=new Set<string>();
  for(const r of rows){
   if(!r.specialty_id)continue;
   if(!prereqs.has(r.specialty_id))prereqs.set(r.specialty_id,[]);
   if(r.grant_start)grants.set(r.specialty_id,{specialtyId:r.specialty_id,startDate:r.grant_start});
   if(r.prerequisite_id){
    prereqs.get(r.specialty_id)!.push(r.prerequisite_id);
    if(r.prerequisite_completed===1)completed.add(r.prerequisite_id);
   }
  }
  const policy=projectSpecialtyMissionAvailability({
   occurrencePathProgramId:scope.pathProgramId,occurrenceLocalDate:scope.localDate,
   missions:[{missionId:id,code:first.code,name:first.name,level:first.level,pathProgramId:scope.pathProgramId,
    status:"ACTIVE",reconciliation:"READY",assignmentId:null,linkedSpecialtyIds:[...prereqs.keys()],
    prerequisiteMissionIds:[]}],
   grantsForVerifiedStudent:[...grants.values()],prerequisitesBySpecialty:prereqs,
   completedSpecialtyIdsForVerifiedStudent:completed,completedMissionIdsForVerifiedStudent:new Set(),
  })[0];
  if(!policy)throw new TypeError("PAP-1494 incomplete Mission evidence");
  output.push({missionId:id,subscriptionResolution:resolution,specialtyAvailable:policy.available,lockReasons:policy.lockReasons});
 }
 return output;
}

export async function readSubscriptionSpecialtyMissionGates(
 db:D1Database,scope:VerifiedSpecialtyOccurrenceScope,missionIds:readonly string[],
):Promise<SubscriptionSpecialtyMissionGate[]>{
 return projectGates(scope,missionIds,await readEvidence(db,scope,missionIds));
}

/** PAP-1494: project once, then assert the exact evidence is unchanged inside
 * the new-selection write batch. The same canonical query backs reads and
 * the guard; no second copy of the Specialty policy or new schema.
 * A changed snapshot (even a benign change) fails closed and may be retried.
 * The caller supplies the already authorized occurrence and includes this
 * statement BEFORE the mutation, audit and receipt in one atomic batch.
 */
export async function prepareSubscriptionSpecialtyMissionWriteGuard(
 db:D1Database,scope:VerifiedSpecialtyOccurrenceScope,missionId:string,
):Promise<D1PreparedStatement|null>{
 const rows=await readEvidence(db,scope,[missionId]);
 const [gate]=projectGates(scope,[missionId],rows);
 if(gate?.missionId!==missionId||!gate.specialtyAvailable||gate.lockReasons.length)return null;
 const snapshot=JSON.stringify(rows.map(r=>[r.mission_id,r.code,r.name,r.level,
  r.subscription_count,r.specialty_id,r.grant_start,r.prerequisite_id,r.prerequisite_completed]));
 const guardSql="SELECT CASE WHEN (SELECT json_group_array(json_array(mission_id,code,name,level,"+
  "subscription_count,specialty_id,grant_start,prerequisite_id,prerequisite_completed)) FROM ("+evidenceSql+"))=? "+
  "AND EXISTS(SELECT 1 FROM learning_missions WHERE id=? AND status='ACTIVE' AND reconciliation_status='READY' "+
  "AND (category IS NULL OR category='PINO Afterschool') AND path_program_id=? AND COALESCE(prerequisite_mission_id,'')='' AND COALESCE(prerequisite_code_snapshot,'')='') "+
  "THEN 1 ELSE abs(-9223372036854775808) END AS specialty_write_guard";
 // SQLite CASE evaluates the error branch only if the evidence is stale.
 // A failed statement aborts the entire D1 atomic batch.
 return db.prepare(guardSql).bind(scope.centerId,scope.studentId,scope.pathProgramId,scope.localDate,
  JSON.stringify([missionId]),snapshot,missionId,scope.pathProgramId);
}

// PAP-2917 · R6 pilot. Only the two already active Fixed missions are eligible.
// PMS draft stages and unrelated subscription grants never become entitlements.
const pilot = {
 path:"01a03c6e-cc58-78f3-aa4f-3e9b3ac2afe2",
 specialty:"01a2a81e-4c78-70be-baf7-f9fe58cea138",
 stages:[
  {id:"01a2ab8a-9145-731b-983c-e6f983ef2538",code:"AC-FIX-VER-CHR-M1-02",goal:"Đo và so sánh hai tương quan tỷ lệ theo mục tiêu tạo hình."},
  {id:"01a2ab8a-976e-726a-acba-1f702d233ebb",code:"AC-FIX-VER-CHR-M1-03",goal:"Ghi nhận hướng lực, nhịp dáng trong phác nhanh."}
 ]
} as const;

export async function readPilotStages(db:D1Database,scope:{centerId:string;studentId:string;localDate:string;teachingContextKey:string;runningClassId:string},
 rows:readonly {missionId:string;missionCodeSnapshot:string;contextKey:string;status:string;studentId:string;centerId:string}[]){
 const selected=pilot.stages.filter(s=>rows.some(r=>r.status==="ASSIGNED"&&r.contextKey===scope.teachingContextKey&&
  r.studentId===scope.studentId&&r.centerId===scope.centerId&&r.missionId===s.id&&r.missionCodeSnapshot===s.code));
 if(!selected.length)return [];
 const course=await db.prepare("SELECT path_program_id FROM running_classes WHERE id=? AND center_id=?")
  .bind(scope.runningClassId,scope.centerId).first<{path_program_id:string}>();
 if(course?.path_program_id!==pilot.path)return [];
 const verified={...scope,pathProgramId:pilot.path};
 const evidence=await readEvidence(db,verified,selected.map(s=>s.id));
 return selected.flatMap(s=>{
  const exact=evidence.filter(e=>e.mission_id===s.id&&e.specialty_id===pilot.specialty&&e.code===s.code);
  if(!projectGates(verified,[s.id],exact)[0]?.specialtyAvailable)return [];
  return [{missionId:s.id,code:s.code,roadmap,specialtyCode:roadmap.specialty,title:roadmap.title,goal:s.goal,
   stage:pilot.stages.findIndex(x=>x.id===s.id)+1,stageCount:pilot.stages.length}];
 });
}
