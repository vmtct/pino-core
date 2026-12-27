import type {RequestContext} from '../../../app/request-context';
import type {AccessService} from '../../access-control/application/access-service';
import type {AccessPrincipal,StaffMemberAccessProof} from '../../access-control/domain/types';
import {SessionFreeClassroomTodayService} from '../../participation/application/session-free-classroom-today-service';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {parseCanonicalId} from '../../../platform/ids/canonical-id';
import {prepareSubscriptionSpecialtyMissionWriteGuard} from './subscription-specialty-mission-eligibility';

export interface TosAssignmentScope {
 centerId:string;studentId:string;runningClassId:string;localDate:string;teachingContextKey:string;
}
export type AssignmentClassroomProjector=Pick<SessionFreeClassroomTodayService,'projectDay'>;
type AssignmentAuthorization={operation:'READ'|'MUTATE'|'CREATE_ACCESS'}|{operation:'CREATE';missionId:string};
const deny=(message:string):never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,
 message,category:'forbidden',httpStatus:403});};
export interface MissionAssignmentDefinitionEvidence {
 status:string;reconciliation_status:string;path_program_id:string|null;
 prerequisite_mission_id:string|null;prerequisite_code_snapshot:string|null;
}
export type MissionAssignmentDefinitionBlockReason =
 'MISSION_INELIGIBLE'|'PREREQUISITE_PROOF_UNAVAILABLE'|null;

/** PAP-1529: definition-level CREATE admission, not an ACL/roster/duplicate-active grant. */
export function missionAssignmentDefinitionReadiness(
 mission:MissionAssignmentDefinitionEvidence|null,pathId:string,
):{allowed:boolean;reason:MissionAssignmentDefinitionBlockReason}{
 if(!mission||mission.status!=='ACTIVE'||mission.reconciliation_status!=='READY'||mission.path_program_id!==pathId)
  return {allowed:false,reason:'MISSION_INELIGIBLE'};
 if(mission.prerequisite_mission_id||mission.prerequisite_code_snapshot)
  return {allowed:false,reason:'PREREQUISITE_PROOF_UNAVAILABLE'};
 return {allowed:true,reason:null};
}

/** PAP-1487 / PAP-1188: server evidence only, independent of catalog read projections. */
export class TosMissionAssignmentAuthority {
 constructor(private readonly db:D1Database,private readonly access:AccessService,
  private readonly principal:AccessPrincipal,private readonly proof:StaffMemberAccessProof|null,
  private readonly projector:AssignmentClassroomProjector=new SessionFreeClassroomTodayService(db)){}

 async authorize(ctx:RequestContext,scope:TosAssignmentScope,options:AssignmentAuthorization={operation:'READ'}):Promise<void|D1PreparedStatement>{
  const p=this.principal;
  if(ctx.actor?.actorType!=='user'||ctx.actor.actorId!==p.userId||!p.staffMemberId||
   !this.proof?.active||this.proof.staffMemberId!==p.staffMemberId)
   deny('MISSION_ASSIGNMENT_STAFF_REQUIRED');
  await this.access.validatePrincipal(p);
  const centerId=parseCanonicalId<'center'>(scope.centerId);
  const runningClassId=parseCanonicalId<'running_class'>(scope.runningClassId);
  await this.access.authorizeSurface(p,'TOS',{centerId,targetStaffMemberId:p.staffMemberId!},this.proof);
  // Authorize the selected Center BEFORE projecting private classroom data.
  const rosterScope=await this.access.getAuthorizedCenterScope(p,'session.roster.view');
  if(!rosterScope.global&&!rosterScope.centerIds.includes(centerId))deny('MISSION_ASSIGNMENT_CENTER_DENIED');
  if(options.operation!=='READ'){
   await this.access.authorize(p,'student.mission_assignment.execute',{centerId});
  }
  // PAP-3011: Staging permits authorized Staff to assign without a teaching shift.
  const staffCreate=ctx.environment==='staging'&&(options.operation==='CREATE_ACCESS'||options.operation==='CREATE');
  if(options.operation!=='READ'&&!staffCreate){
   // Other writes and environments still require actual
   // Workforce TEACHER responsibility on the precise classroom occurrence.
   // TA, another class/date/Center, or cancelled responsibility fail closed.
   const teacher=await this.db.prepare(`SELECT r.id FROM workforce_running_class_responsibilities r
    JOIN workforce_shift_assignments s ON s.id=r.shift_assignment_id
    WHERE r.role_type='TEACHER' AND r.status='ACTIVE'
      AND r.running_class_id=? AND s.status='ACTIVE'
      AND s.staff_member_id=? AND s.center_id=? AND s.work_date=?
    LIMIT 1`).bind(runningClassId,p.staffMemberId,centerId,scope.localDate).first<{id:string}>();
   if(!teacher)deny('MISSION_ASSIGNMENT_TEACHER_RESPONSIBILITY_DENIED');
  }
  // A read verifies one occurrence. Avoid resolving unrelated rosters in this Center.
  const input={centerId,localDate:scope.localDate,asOfEffectiveInstant:new Date().toISOString()};
  const day=options.operation==='READ'
    ? await this.projector.projectDay(input,runningClassId)
    : await this.projector.projectDay(input);
  const item=day.occurrences.find(o=>o.runningClassId===runningClassId&&o.teachingContextKey===scope.teachingContextKey);
  if(day.centerId!==centerId||day.localDate!==scope.localDate||!item||
   item.occurrence.status!=='PROJECTED'||item.occurrence.centerId!==centerId||
   item.occurrence.runningClassId!==runningClassId||item.occurrence.localDate!==scope.localDate)
   return deny('MISSION_ASSIGNMENT_OCCURRENCE_DENIED');
  if(!item.roster.some(s=>s.studentProfileId===scope.studentId&&s.status==='CANDIDATE'))
   deny('MISSION_ASSIGNMENT_STUDENT_DENIED');
  const pathId=parseCanonicalId<'path_program'>(item.occurrence.pathProgramId);
  await this.access.authorize(p,'session.roster.view',{centerId,pathId,runningClassId});
  // Existing assignments retain their lifecycle independently of catalog eligibility.
  if(options.operation!=='CREATE')return;
  const mission=await this.db.prepare('SELECT status,reconciliation_status,path_program_id,prerequisite_mission_id,prerequisite_code_snapshot FROM learning_missions WHERE id=?')
   .bind(options.missionId).first<MissionAssignmentDefinitionEvidence>();
  // Shared with TOS eligible choice metadata; the actual writer still independently
  // checks actor, Center, occurrence, roster, scope, CAS and replay.
  const readiness=missionAssignmentDefinitionReadiness(mission,pathId);
  if(readiness.reason==='MISSION_INELIGIBLE')return deny('MISSION_ASSIGNMENT_MISSION_INELIGIBLE');
  if(readiness.reason==='PREREQUISITE_PROOF_UNAVAILABLE')
   deny('MISSION_ASSIGNMENT_PREREQUISITE_PROOF_UNAVAILABLE');
  const guard=await prepareSubscriptionSpecialtyMissionWriteGuard(this.db,{
   centerId,studentId:scope.studentId,pathProgramId:pathId,localDate:scope.localDate,
  },options.missionId);
  if(!guard)return deny('MISSION_ASSIGNMENT_SPECIALTY_LOCKED');
  return guard;
 }
}
