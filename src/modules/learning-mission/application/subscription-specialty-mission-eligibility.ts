import {current} from "./pathway-registry";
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
  subscription_count:number;subscription_id:string|null;specialty_id:string|null;grant_start:string|null;
  prerequisite_id:string|null;prerequisite_completed:number;
}
const validDate=(date:string)=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&
  Number.isFinite(Date.parse(date+"T12:00:00Z"))&&new Date(date+"T12:00:00Z").toISOString().slice(0,10)===date;

// One statement, one read snapshot; no cross-subscription OR and no SQL writes.
// Evaluate each active subscription independently; never union grant evidence.
// Retain an unlinked active/READY mission (it is locked, not hidden).
const subscriptionSql = [
 "WITH scope AS (SELECT ? center_id, ? student_id, ? path_id, ? local_date),",
 "eligible_subs AS (SELECT s.id FROM subscriptions s CROSS JOIN scope q",
 " JOIN centers c ON c.id=s.center_id AND c.status='active'",
 " JOIN student_profile_identity_view sp ON sp.id=s.student_profile_id AND sp.status='ACTIVE'",
 " WHERE s.center_id=q.center_id AND s.student_profile_id=q.student_id AND s.path_program_id=q.path_id",
 " AND s.lifecycle='ACTIVE' AND s.service_starts_on<=q.local_date",
 " AND (s.contractual_ends_on IS NULL OR s.contractual_ends_on>=q.local_date)",
 " AND EXISTS (SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=s.student_profile_id AND a.center_id=s.center_id)),",
 "sub_count AS (SELECT COUNT(*) n FROM eligible_subs)",
].join(" ");
const evidenceSql = [subscriptionSql,
 " SELECT m.id mission_id,m.code,m.name,m.level,(SELECT n FROM sub_count) subscription_count,",
 " s.id subscription_id,v2.id specialty_id,g.effective_from_local_date grant_start,pr.prerequisite_specialty_id prerequisite_id,",
 " CASE WHEN pre.id IS NOT NULL AND pg.completed=1 AND pg.effective_from_local_date<=q.local_date",
 " AND date(pg.completed_at,'+7 hours')<=q.local_date THEN 1 ELSE 0 END prerequisite_completed",
 " FROM learning_missions m CROSS JOIN scope q",
 " LEFT JOIN eligible_subs s ON 1=1",
 " LEFT JOIN (learning_specialty_v2_mission_links ml JOIN learning_specialties_v2 v2",
 " ON v2.id=ml.specialty_id AND v2.status='ACTIVE')",
 " ON ml.mission_id=m.id AND v2.path_program_id=m.path_program_id",
 " LEFT JOIN subscription_specialty_grants g ON g.specialty_id=v2.id AND g.subscription_id=s.id",
 " LEFT JOIN learning_specialty_v2_prerequisites pr ON pr.specialty_id=v2.id",
 " LEFT JOIN learning_specialties_v2 pre ON pre.id=pr.prerequisite_specialty_id",
 " AND pre.status='ACTIVE' AND pre.path_program_id=q.path_id",
 " LEFT JOIN subscription_specialty_grants pg ON pg.specialty_id=pre.id AND pg.subscription_id=s.id",
 " WHERE m.id IN (SELECT value FROM json_each(?)) AND m.path_program_id=q.path_id",
 " AND m.status='ACTIVE' AND m.reconciliation_status='READY' AND (m.category IS NULL OR m.category='PINO Afterschool') ORDER BY m.id,s.id,v2.id,pr.prerequisite_specialty_id",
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
  const groups=new Map<string,EvidenceRow[]>();
  for(const row of rows){
   if(row.subscription_id===null)continue;
   if(!groups.has(row.subscription_id))groups.set(row.subscription_id,[]);
   groups.get(row.subscription_id)!.push(row);
  }
  if(groups.size!==first.subscription_count||
    (groups.size>0&&rows.some(r=>r.subscription_id===null)))
   throw new TypeError("PAP-3156 inconsistent Subscription evidence");
  const policies=[...groups.values()].map(policyFor);
  const qualifying=policies.filter(policy=>policy.available);
  const resolution=qualifying.length===1||groups.size===1?"UNIQUE":groups.size===0?"NONE":"AMBIGUOUS";
  const policy=qualifying.length===1?qualifying[0]:groups.size===1?policies[0]:null;
  output.push({missionId:id,subscriptionResolution:resolution,specialtyAvailable:policy?.available??false,
   lockReasons:policy?.lockReasons??[{code:"NO_EFFECTIVE_SPECIALTY_GRANT"}]});
  function policyFor(rows:EvidenceRow[]){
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
   missions:[{missionId:id,code:rows[0]!.code,name:rows[0]!.name,level:rows[0]!.level,pathProgramId:scope.pathProgramId,
    status:"ACTIVE",reconciliation:"READY",assignmentId:null,linkedSpecialtyIds:[...prereqs.keys()],
    prerequisiteMissionIds:[]}],
   grantsForVerifiedStudent:[...grants.values()],prerequisitesBySpecialty:prereqs,
   completedSpecialtyIdsForVerifiedStudent:completed,completedMissionIdsForVerifiedStudent:new Set(),
  })[0];
  if(!policy)throw new TypeError("PAP-1494 incomplete Mission evidence");
  return policy;
  }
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
  r.subscription_count,r.subscription_id,r.specialty_id,r.grant_start,r.prerequisite_id,r.prerequisite_completed]));
 const guardSql="SELECT CASE WHEN (SELECT json_group_array(json_array(mission_id,code,name,level,"+
  "subscription_count,subscription_id,specialty_id,grant_start,prerequisite_id,prerequisite_completed)) FROM ("+evidenceSql+"))=? "+
  "AND EXISTS(SELECT 1 FROM learning_missions WHERE id=? AND status='ACTIVE' AND reconciliation_status='READY' "+
  "AND (category IS NULL OR category='PINO Afterschool') AND path_program_id=? AND COALESCE(prerequisite_mission_id,'')='' AND COALESCE(prerequisite_code_snapshot,'')='') "+
  "THEN 1 ELSE abs(-9223372036854775808) END AS specialty_write_guard";
 // SQLite CASE evaluates the error branch only if the evidence is stale.
 // A failed statement aborts the entire D1 atomic batch.
 return db.prepare(guardSql).bind(scope.centerId,scope.studentId,scope.pathProgramId,scope.localDate,
  JSON.stringify([missionId]),snapshot,missionId,scope.pathProgramId);
}

export async function learnerPlans(db:D1Database,bucket:Pick<R2Bucket,"get">,scope:{centerId:string;studentId:string;runningClassId:string;localDate:string}){
 const {results}=await db.prepare(subscriptionSql.replace("? path_id","(SELECT path_program_id FROM running_classes WHERE id=? AND center_id=?) path_id")+" "+`
 SELECT v.id,v.path_program_id path FROM eligible_subs s
 JOIN subscription_specialty_grants g ON g.subscription_id=s.id
 JOIN learning_specialties_v2 v ON v.id=g.specialty_id CROSS JOIN scope q
 WHERE v.path_program_id=q.path_id AND v.status='ACTIVE' AND g.effective_from_local_date<=q.local_date
 AND NOT EXISTS(SELECT 1 FROM learning_specialty_v2_prerequisites r
 WHERE r.specialty_id=v.id AND NOT EXISTS(
 SELECT 1 FROM subscription_specialty_grants pg JOIN learning_specialties_v2 pre ON pre.id=pg.specialty_id
 WHERE pg.subscription_id=s.id AND pg.specialty_id=r.prerequisite_specialty_id
 AND pre.status='ACTIVE' AND pre.path_program_id=q.path_id AND pg.completed=1
 AND pg.effective_from_local_date<=q.local_date AND date(pg.completed_at,'+7 hours')<=q.local_date))
 GROUP BY v.id,v.path_program_id HAVING COUNT(DISTINCT s.id)=1
 ORDER BY v.name,v.id`).bind(scope.centerId,scope.studentId,scope.runningClassId,scope.centerId,scope.localDate).all<{id:string;path:string}>();
 const plans=[];
 for(const {id,path} of results){
  const entry=await current(bucket,id);
  if(entry?.value.path===path)plans.push({id,version:entry.value.version,plan:entry.value.plan});
 }
 return plans;
}
