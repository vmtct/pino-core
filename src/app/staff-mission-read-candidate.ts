import type {RequestContext} from './request-context';
import {parseCanonicalId} from '../platform/ids/canonical-id';
import type {AccessPrincipal} from '../modules/access-control/domain/types';
import {prepareStaffMissionOperationProof} from '../modules/access-control/application/staff-mission-operation-proof';
import {prepareStaffMissionIdentityCommitProof} from '../modules/learning-mission/application/staff-mission-identity-commit-proof';
import {StaffMissionAssignmentError} from '../modules/learning-mission/domain/staff-mission-assignment';

const deny=(code:string):never=>{throw new StaffMissionAssignmentError(code);};
interface Page {centerId:string;afterId?:string;limit?:number}
interface AssignmentRow {id:string;missionId:string;missionCode:string;missionName:string;plsValueSnapshot:number;status:string;version:number;assignedAt:string;updatedAt:string;staffMemberId:string;staffDisplayLabel:string;completedOnce:number}
interface CatalogRow {id:string;code:string;name:string;version:number;plsValue:number;reconciliation:string;prerequisiteMissionId:string|null}
const page=(input:Page)=>{
 const limit=input.limit??50;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)return deny('STAFF_MISSION_PAGE_INVALID');
 return {centerId:parseCanonicalId<'center'>(input.centerId),after:input.afterId===undefined?'':parseCanonicalId(input.afterId),limit};
};
const resultPage=<T extends {id:string}>(rows:T[],limit:number)=>{
 const items=rows.slice(0,limit);
 return {items,nextCursor:rows.length>limit?items[items.length-1]!.id:null};
};
/** Unmounted read adapter; constructed only with authenticated server principal.
 * Guard and projection share the same read-only D1 batch. View does not grant mutation. */
export function createStaffMissionReadCandidate(db:D1Database,ctx:RequestContext,principal:AccessPrincipal){
 const self=async(centerId:string)=>{
  const staffId=principal.staffMemberId;if(!staffId)return deny('STAFF_MISSION_READ_DENIED');
  const link=await db.prepare('SELECT person_id FROM person_staff_member_links WHERE staff_member_id=?').bind(staffId).all<{person_id:string}>();
  if(link.results.length!==1)return deny('STAFF_MISSION_READ_DENIED');
  const identity=await prepareStaffMissionIdentityCommitProof(db,ctx,{centerId,expectedStaffId:staffId,expectedPersonId:link.results[0]!.person_id});
  if(!identity.affiliation)return deny('STAFF_MISSION_READ_DENIED');
  const acl=await prepareStaffMissionOperationProof(db,ctx,principal,{operation:'VIEW_SELF',centerId,targetStaffMemberId:staffId});
  return {identity,assertions:[identity.assertion,acl.assertion]};
 };
 async function readRows<T>(guards:D1PreparedStatement[],query:D1PreparedStatement){
  const result=await db.batch<T>([...guards,query]);
  if(result.length!==guards.length+1||result.some(r=>!r.success))return deny('STAFF_MISSION_READ_DENIED');
  return result[result.length-1]!.results;
 }
 async function listAssignments(input:Page&{surface:'TOS'|'BO';assignmentId?:string}){
  const p=page(input);
  const detail=input.assignmentId===undefined?null:parseCanonicalId<'staff_mission_assignment'>(input.assignmentId);
  if(detail!==null&&input.afterId!==undefined)return deny('STAFF_MISSION_PAGE_INVALID');
  let guards:D1PreparedStatement[],staffId:string|null=null,personId:string|null=null;
  if(input.surface==='TOS'){
   const proof=await self(p.centerId);guards=proof.assertions;staffId=proof.identity.staffMemberId;personId=proof.identity.personId;
  }else if(input.surface==='BO'){
   const acl=await prepareStaffMissionOperationProof(db,ctx,principal,{operation:'VIEW_BO',centerId:p.centerId});
   guards=[acl.assertion];
  }else return deny('STAFF_MISSION_READ_DENIED');
  const q=db.prepare(`SELECT a.id,a.mission_id missionId,a.mission_code_snapshot missionCode,a.mission_name_snapshot missionName,
   a.pls_value_snapshot plsValueSnapshot,a.status,a.version,a.assigned_at assignedAt,a.updated_at updatedAt,
   a.staff_member_id staffMemberId,s.display_label staffDisplayLabel,
   EXISTS(SELECT 1 FROM staff_mission_assignment_candidate_events e WHERE e.assignment_id=a.id AND e.action='COMPLETE') completedOnce
   FROM staff_mission_assignment_candidate_state a
   JOIN workforce_staff_members s ON s.id=a.staff_member_id
   JOIN person_staff_member_links l ON l.staff_member_id=s.id AND l.person_id=a.person_id
   JOIN persons pp ON pp.id=a.person_id
   WHERE a.center_id=? AND a.id>? AND (? IS NULL OR a.id=?)
   AND (? IS NULL OR (a.staff_member_id=? AND a.person_id=?))
   ORDER BY a.id LIMIT ?`).bind(p.centerId,p.after,detail,detail,staffId,staffId,personId,p.limit+1);
  const rows=await readRows<AssignmentRow>(guards,q);
  return resultPage(rows.map(({completedOnce,...r})=>({...r,cancelWindowOpen:r.status==='ASSIGNED'&&r.version===1&&completedOnce===0})),p.limit);
 }
 async function listCatalog(input:Page){
  const p=page(input),proof=await self(p.centerId);
  const q=db.prepare(`SELECT id,code,name,version,pls_value plsValue,reconciliation_status reconciliation,
   prerequisite_mission_id prerequisiteMissionId FROM learning_missions
   WHERE category='Staff Training' AND status='ACTIVE' AND id>? ORDER BY id LIMIT ?`).bind(p.after,p.limit+1);
  // A READY catalog row is not a promise of registration eligibility.
  return resultPage(await readRows<CatalogRow>(proof.assertions,q),p.limit);
 }
 return {listAssignments,listCatalog};
}
