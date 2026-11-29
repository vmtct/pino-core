import type {RequestContext} from '../../../app/request-context';
import {parseCanonicalId} from '../../../platform/ids/canonical-id';
import {StaffMissionAssignmentError} from '../domain/staff-mission-assignment';
import {prepareStaffMissionIdentityCommitProof} from './staff-mission-identity-commit-proof';
import {prepareStaffMissionCatalogPrerequisite} from './staff-mission-catalog-prerequisite';

const deny=(code:string):never=>{throw new StaffMissionAssignmentError(code);};
const definitionQuery=`SELECT id,version,code,name,pls_value,category,status,reconciliation_status,
 prerequisite_mission_id,prerequisite_code_snapshot FROM learning_missions WHERE id=?`;
interface Definition {id:string;version:number;code:string;name:string;pls_value:number;category:string;status:string;
 reconciliation_status:string;prerequisite_mission_id:string|null;prerequisite_code_snapshot:string|null}
const prerequisiteQuery=`SELECT id,version FROM staff_mission_assignment_candidate_state
 WHERE staff_member_id=? AND person_id=? AND center_id=? AND mission_id=? AND status='COMPLETED'`;
interface Prerequisite {id:string;version:number}

/** Approved A: business evidence only. Caller MUST independently authorize operation
 * and scope with canonical AccessService and include its commit-time guard. */
export async function prepareStaffMissionPolicyARegistration(db:D1Database,ctx:RequestContext,input:{
 centerId:string;expectedStaffId:string;expectedPersonId:string;missionId:string;
}){
 const identity=await prepareStaffMissionIdentityCommitProof(db,ctx,input);
 if(!identity.affiliation)return deny('STAFF_MISSION_AFFILIATION_REQUIRED');
 const missionId=parseCanonicalId<'learning_mission'>(input.missionId);
 const definition=await db.prepare(definitionQuery).bind(missionId).first<Definition>();
 if(!definition||definition.category!=='Staff Training'||definition.status!=='ACTIVE'||definition.reconciliation_status!=='READY'
 ||!Number.isSafeInteger(definition.version)||definition.version<1||!Number.isSafeInteger(definition.pls_value)||definition.pls_value<0
 ||!definition.code.trim()||!definition.name.trim())return deny('STAFF_MISSION_DEFINITION_UNAVAILABLE');
 const m=definition;
 const assertions=[identity.assertion,db.prepare(`WITH observed AS (${definitionQuery})
 SELECT CASE WHEN EXISTS(SELECT 1 FROM observed WHERE version=? AND code=? AND name=? AND pls_value=?
 AND category=? AND status=? AND reconciliation_status=? AND prerequisite_mission_id IS ?
 AND prerequisite_code_snapshot IS ?) THEN 1 ELSE json_extract('!','$') END AS guard_ok`)
 .bind(missionId,m.version,m.code,m.name,m.pls_value,m.category,m.status,m.reconciliation_status,m.prerequisite_mission_id,m.prerequisite_code_snapshot)];
 let prerequisite:Prerequisite|null=null;
 if(m.prerequisite_mission_id!==null){
  const required=parseCanonicalId<'learning_mission'>(m.prerequisite_mission_id);
  if(required===missionId)return deny('STAFF_MISSION_PREREQUISITE_UNRESOLVED');
  const fresh=await prepareStaffMissionCatalogPrerequisite(db,missionId,{
   category:'Staff Training',prerequisiteMissionId:required,prerequisiteCodeSnapshot:m.prerequisite_code_snapshot,
   diagnostics:['PREREQUISITE_UNRESOLVED'],reconciliation:'PENDING',
  });
  if(fresh.data.reconciliation!=='READY'||fresh.assertions.length!==1)return deny('STAFF_MISSION_PREREQUISITE_UNRESOLVED');
  assertions.push(...fresh.assertions);
  const args=[identity.staffMemberId,identity.personId,identity.centerId,required];
  const rows=(await db.prepare(prerequisiteQuery).bind(...args).all<Prerequisite>()).results;
  if(rows.length!==1)return deny('STAFF_MISSION_PREREQUISITE_REQUIRED');
  prerequisite=rows[0]!;
  assertions.push(db.prepare(`WITH observed AS (${prerequisiteQuery})
 SELECT CASE WHEN (SELECT COUNT(*) FROM observed)=1 AND EXISTS(SELECT 1 FROM observed WHERE id=? AND version=?)
 THEN 1 ELSE json_extract('!','$') END AS guard_ok`).bind(...args,prerequisite.id,prerequisite.version));
 }else if(m.prerequisite_code_snapshot!==null)return deny('STAFF_MISSION_PREREQUISITE_UNRESOLVED');
 return {identity,definition:{version:m.version,code:m.code,name:m.name,plsValue:m.pls_value},prerequisite,assertions};
}

const cutoffQuery=`SELECT a.id,a.status,a.version,a.staff_member_id,a.person_id,
 EXISTS(SELECT 1 FROM staff_mission_assignment_candidate_events e WHERE e.assignment_id=a.id AND e.action='COMPLETE') completed_once
 FROM staff_mission_assignment_candidate_state a WHERE a.id=? AND a.center_id=?`;
interface Cutoff {id:string;status:string;version:number;staff_member_id:string;person_id:string;completed_once:number}
/** Recorded lifecycle cutoff, not a claim about physical offline start. */
export async function prepareStaffMissionPolicyACancel(db:D1Database,ctx:RequestContext,input:{
 centerId:string;expectedStaffId:string;expectedPersonId:string;assignmentId:string;
}){
 const identity=await prepareStaffMissionIdentityCommitProof(db,ctx,input);
 if(!identity.affiliation)return deny('STAFF_MISSION_AFFILIATION_REQUIRED');
 const args=[parseCanonicalId<'staff_mission_assignment'>(input.assignmentId),identity.centerId];
 const row=await db.prepare(cutoffQuery).bind(...args).first<Cutoff>();
 if(!row||row.staff_member_id!==identity.staffMemberId||row.person_id!==identity.personId||
 row.status!=='ASSIGNED'||row.completed_once!==0||row.version!==1)return deny('STAFF_MISSION_CANCEL_WINDOW_CLOSED');
 return {startState:'NOT_STARTED' as const,assertions:[identity.assertion,db.prepare(`WITH observed AS (${cutoffQuery})
 SELECT CASE WHEN EXISTS(SELECT 1 FROM observed WHERE staff_member_id=? AND person_id=? AND status='ASSIGNED'
 AND version=1 AND completed_once=0) THEN 1 ELSE json_extract('!','$') END AS guard_ok`)
 .bind(...args,identity.staffMemberId,identity.personId)]};
}
