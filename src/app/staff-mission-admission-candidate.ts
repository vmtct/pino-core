import type {RequestContext} from './request-context';
import {parseCanonicalId} from '../platform/ids/canonical-id';
import type {AccessPrincipal} from '../modules/access-control/domain/types';
import {prepareStaffMissionOperationProof} from '../modules/access-control/application/staff-mission-operation-proof';
import {prepareStaffMissionIdentityCommitProof} from '../modules/learning-mission/application/staff-mission-identity-commit-proof';
import {prepareStaffMissionPolicyARegistration,prepareStaffMissionPolicyACancel} from '../modules/learning-mission/application/staff-mission-policy-a-proof';
import {StaffMissionAssignmentError} from '../modules/learning-mission/domain/staff-mission-assignment';
import type {StaffMissionRegistrationAdmission} from '../modules/learning-mission/application/staff-mission-registration-candidate';
import type {StaffMissionLifecycleAdmission} from '../modules/learning-mission/application/staff-mission-lifecycle-candidate';

const deny=():never=>{throw new StaffMissionAssignmentError('STAFF_MISSION_ADMISSION_DENIED');};
/** Internal request-scoped composition. Only a verified server principal may
 * construct this adapter. No transport, registry sync or permission grant. */
export function createStaffMissionAdmissionCandidate(db:D1Database,ctx:RequestContext,principal:AccessPrincipal){
 const actor=(a:string)=>{if(a!==principal.userId||ctx.actor?.actorType!=='user'||ctx.actor.support||ctx.actor.actorId!==a||ctx.actor.subject!==principal.externalSubject||principal.externalProvider==='support')deny();};
 const self=async(a:string,centerId:string,operation:'REGISTER_SELF'|'CANCEL_SELF')=>{
  actor(a);const staff=principal.staffMemberId;if(!staff)return deny();
  const link=await db.prepare('SELECT person_id FROM person_staff_member_links WHERE staff_member_id=?').bind(staff).all<{person_id:string}>();
  if(link.results.length!==1)return deny();
  const identity=await prepareStaffMissionIdentityCommitProof(db,ctx,{centerId,expectedStaffId:staff,expectedPersonId:link.results[0]!.person_id});
  if(!identity.affiliation)return deny();
  const acl=await prepareStaffMissionOperationProof(db,ctx,principal,{operation,centerId,targetStaffMemberId:staff});
  return {staffMemberId:identity.staffMemberId,personId:identity.personId,assertions:[identity.assertion,acl.assertion]};
 };
 const registration:StaffMissionRegistrationAdmission={
  async authorizeSelf(a,c){const p=await self(a,c,'REGISTER_SELF');return {staffMemberId:p.staffMemberId,personId:p.personId};},
  async proveNew(a,c,m,expected){
   const p=await self(a,c,'REGISTER_SELF');
   if(p.staffMemberId!==expected.staffMemberId||p.personId!==expected.personId)return deny();
   const business=await prepareStaffMissionPolicyARegistration(db,ctx,{centerId:c,expectedStaffId:p.staffMemberId,expectedPersonId:p.personId,missionId:m});
   return {facts:{staffMemberId:p.staffMemberId,personId:p.personId,actorStaffMemberId:p.staffMemberId,centerId:c,missionId:m,
    activeEmployment:true,centerEligible:true,mission:{category:'Staff Training',status:'ACTIVE'},prerequisitesSatisfied:true},
    definition:business.definition,assertions:[...p.assertions,...business.assertions]};
  },
 };
 type Target=Parameters<StaffMissionLifecycleAdmission['authorize']>[1];
 type Action=Parameters<StaffMissionLifecycleAdmission['authorize']>[2];
 const targetProof=async(a:string,target:Target,action:Action)=>{
  actor(a);
  if(action==='CANCEL'){
   const p=await self(a,target.centerId,'CANCEL_SELF');
   if(p.staffMemberId!==target.staffMemberId||p.personId!==target.personId)return deny();
   return p.assertions;
  }
  if(principal.staffMemberId===target.staffMemberId)return deny();
  const acl=await prepareStaffMissionOperationProof(db,ctx,principal,{operation:action,centerId:target.centerId,targetStaffMemberId:target.staffMemberId});
  const query=`SELECT 1 FROM staff_mission_assignment_candidates a
   JOIN workforce_staff_members s ON s.id=a.staff_member_id
   JOIN person_staff_member_links l ON l.staff_member_id=s.id AND l.person_id=a.person_id
   JOIN persons p ON p.id=a.person_id JOIN centers c ON c.id=a.center_id AND c.status='active'
   WHERE a.id=? AND a.center_id=? AND a.staff_member_id=? AND a.person_id=?`;
  const args=[target.assignmentId,target.centerId,parseCanonicalId<'staff_member'>(target.staffMemberId),parseCanonicalId<'person'>(target.personId)];
  if(!await db.prepare(query).bind(...args).first())return deny();
  return [acl.assertion,db.prepare(`SELECT CASE WHEN EXISTS(${query}) THEN 1 ELSE json_extract('!','$') END AS target_guard`).bind(...args)];
 };
 const lifecycle:StaffMissionLifecycleAdmission={
  async authorize(a,t,action){await targetProof(a,t,action);return {actorStaffMemberId:principal.staffMemberId};},
  async proveTransition(a,t,action){
   const assertions=await targetProof(a,t,action);
   if(action==='CANCEL'){
    const cutoff=await prepareStaffMissionPolicyACancel(db,ctx,{assignmentId:t.assignmentId,centerId:t.centerId,expectedStaffId:t.staffMemberId,expectedPersonId:t.personId});
    return {startState:cutoff.startState,assertions:[...assertions,...cutoff.assertions]};
   }
   // COMPLETE and REOPEN use recorded lifecycle state, not offline start evidence.
   return {startState:'UNKNOWN',assertions};
  },
 };
 return {registration,lifecycle};
}
