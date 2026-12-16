/** PAP-1319 / Epic PAP-727: least-privilege TOS Mission choices.
 * A classroom roster read does NOT grant BO/global Mission Catalog access.
 * Scope is built from server-projected occurrence and actual roster, not client Path.
 */
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal,StaffMemberAccessProof} from "../../modules/access-control/domain/types";
import {SessionFreeClassroomTodayService} from "../../modules/participation/application/session-free-classroom-today-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import type {RequestContext} from "../../app/request-context";
import {projectMissionTags} from "../../modules/learning-mission/application/mission-tag-projection";
import {missionAssignmentDefinitionReadiness,type MissionAssignmentDefinitionEvidence} from "../../modules/learning-mission/application/tos-mission-assignment-authority";

import {readSubscriptionSpecialtyMissionGates} from "../../modules/learning-mission/application/subscription-specialty-mission-eligibility";
import type {SpecialtyMissionLockReason} from "../../modules/learning-mission/domain/specialty-mission-availability";

type Projector=Pick<SessionFreeClassroomTodayService,"projectDay">;
type Input={centerId:string;runningClassId:string;studentId:string;localDate:string;teachingContextKey:string;limit:number;offset:number};
function deny():never {throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"No authorized TOS Mission choices",category:"forbidden",httpStatus:403})}
const invalid=(message:string):never=>{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400})};
interface MissionRow extends MissionAssignmentDefinitionEvidence {
 id:string;code:string;name:string;level:number;assignment_id:string|null;
}
export async function projectTosEligibleMissions(
 db:D1Database,ctx:RequestContext,access:AccessService,principal:AccessPrincipal,
 proof:StaffMemberAccessProof|null,input:Input,
 projector:Projector=new SessionFreeClassroomTodayService(db),
){
 if(ctx.actor?.actorType!=="user"||ctx.actor.actorId!==principal.userId
  ||!principal.staffMemberId||!proof?.active||proof.staffMemberId!==principal.staffMemberId)deny();
 const centerId=parseCanonicalId<"center">(input.centerId),
  runningClassId=parseCanonicalId<"running_class">(input.runningClassId),
  studentId=parseCanonicalId<"student_profile">(input.studentId);
 const localDate=input.localDate;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(localDate)
   ||!Number.isFinite(Date.parse(localDate+"T12:00:00Z"))
   ||new Date(localDate+"T12:00:00Z").toISOString().slice(0,10)!==localDate)
  invalid("Invalid classroom date");
 if(input.teachingContextKey!==runningClassId+":"+localDate)invalid("Invalid occurrence key");
 if(!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>100
  ||!Number.isSafeInteger(input.offset)||input.offset<0||input.offset>10000)
  invalid("Invalid Mission page");
 const staffMemberId=principal.staffMemberId;
 if(!staffMemberId)deny();
 await access.authorizeSurface(principal,"TOS",{targetStaffMemberId:staffMemberId},proof);
 const day=await projector.projectDay({centerId,localDate,asOfEffectiveInstant:new Date().toISOString()});
 const occurrence=day.occurrences.find(o=>o.runningClassId===runningClassId&&o.teachingContextKey===input.teachingContextKey);
 if(!occurrence)deny();
 if(!occurrence.roster.some(member=>member.studentProfileId===studentId&&member.status==="CANDIDATE"))deny();
 const pathId=occurrence.occurrence.pathProgramId;
 await access.authorize(principal,"session.roster.view",{centerId,pathId,runningClassId});
 const sql="SELECT m.id,m.code,m.name,m.level,m.status,m.reconciliation_status,m.path_program_id,"+
   "m.prerequisite_mission_id,m.prerequisite_code_snapshot,("+
   "SELECT a.id FROM student_mission_assignments a WHERE a.mission_id=m.id AND a.center_id=? "+
   "AND a.student_profile_id=? AND a.status='ASSIGNED' AND (a.context_key=? OR a.context_key='') "+
   "ORDER BY CASE WHEN a.context_key=? THEN 0 ELSE 1 END,a.id LIMIT 1) assignment_id "+
   "FROM learning_missions m WHERE m.status='ACTIVE' AND m.reconciliation_status='READY' AND (m.category IS NULL OR m.category='PINO Afterschool') "+
   "AND (m.path_program_id=? OR m.path_key_snapshot=?) ORDER BY m.code,m.id LIMIT ? OFFSET ?";
 const rows=await db.prepare(sql).bind(centerId,studentId,input.teachingContextKey,input.teachingContextKey,
  pathId,pathId,input.limit+1,input.offset).all<MissionRow>();
 const page=await projectMissionTags(db,ctx.environment,rows.results.slice(0,input.limit));
 // PAP-1494: read only after authorized actual occurrence, keep pagination stable.
 // Do not release this wire extension independently of source-owned writer guards.
 const gates=new Map((await readSubscriptionSpecialtyMissionGates(db,{
  centerId,studentId,pathProgramId:pathId,localDate,
 },page.map(m=>m.id))).map(gate=>[gate.missionId,gate]));
 return {centerId,runningClassId,studentId,localDate,teachingContextKey:input.teachingContextKey,
  pathProgramId:pathId,
  // Preserve every Diary-eligible Mission and its ordering. Definition-level
  // Assignment admission is additive metadata, not permission to execute CREATE.
  items:page.map(m=>{
   const admission=missionAssignmentDefinitionReadiness(m,pathId);
   const gate=gates.get(m.id);
   const lockReasons:SpecialtyMissionLockReason[]=gate?[...gate.lockReasons]:[{code:"NO_EFFECTIVE_SPECIALTY_GRANT"}];
   // Preserve the existing fail-closed Mission prerequisite proof boundary.
   if(admission.reason==="PREREQUISITE_PROOF_UNAVAILABLE"){
    lockReasons.push({code:"MISSION_PREREQUISITE_INCOMPLETE",...(m.prerequisite_mission_id?{relatedId:m.prerequisite_mission_id}:{})});
   }
   if((!gate?.specialtyAvailable||!admission.allowed)&&!lockReasons.length)
    lockReasons.push({code:"NO_EFFECTIVE_SPECIALTY_GRANT"});
   return {missionId:m.id,code:m.code,name:m.name,level:m.level,assignmentId:m.assignment_id,
    assignmentDefinitionEligible:admission.allowed,assignmentDefinitionBlockReason:admission.reason,
    ...(m.tags?{tags:m.tags}:{}),
    available:gate?.specialtyAvailable===true&&admission.allowed&&lockReasons.length===0,lockReasons};
  }),
  hasMore:rows.results.length>input.limit};
}
