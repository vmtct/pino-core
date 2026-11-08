/**
 * PAP-1682 / PAP-1676 MISSION-ASSIGNMENT.
 * Standalone durable execution events, independent of Diary and full Result/Progression.
 * The calling transport supplies server-derived source and permission; never trust a client actor.
 */
import type {RequestContext} from '../../../app/request-context';
import {createCanonicalId,parseCanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {initialMissionExecution,planMissionCompletion,MissionCompletionContractError,
 type MissionCompletionAction,type MissionExecutionStatus} from '../domain/mission-completion-signal';

export interface MissionCompletionAccess {
 authorize(permission:'READ'|'COMPLETE'|'REOPEN',actor:string,centerId:string):Promise<void>;
}
export interface MissionCompletionCommand {
 expectedVersion:number;
 reason?:string|null;
 idempotencyKeyHash:string;
 requestFingerprint:string;
}
interface AssignmentRow {id:string;center_id:string;status:'ASSIGNED'|'CANCELLED'}
interface StateRow {assignment_id:string;center_id:string;status:MissionExecutionStatus;version:number;updated_at:string;updated_by_user_id:string}
interface EventRow {
 id:string;assignment_id:string;center_id:string;version:number;action:MissionCompletionAction;
 source:'TOS'|'BO';status_before:MissionExecutionStatus;status_after:MissionExecutionStatus;
 actor_user_id:string;reason:string|null;occurred_at:string;
}
const fail=(code:string):never=>{throw new MissionCompletionContractError(code)};
export interface MissionCompletionProjection {
 assignmentId:string;
 centerId:string;
 assignmentStatus:'ASSIGNED'|'CANCELLED';
 executionStatus:MissionExecutionStatus;
 executionVersion:number;
 updatedAt:string|null;
 updatedByUserId:string|null;
}
export interface MissionCompletionEvent {
 id:string;assignmentId:string;centerId:string;version:number;
 action:MissionCompletionAction;source:'TOS'|'BO';statusBefore:MissionExecutionStatus;
 statusAfter:MissionExecutionStatus;actorUserId:string;reason:string|null;occurredAt:string;
}
const mapEvent=(r:EventRow):MissionCompletionEvent=>({
 id:r.id,assignmentId:r.assignment_id,centerId:r.center_id,version:r.version,
 action:r.action,source:r.source,statusBefore:r.status_before,statusAfter:r.status_after,
 actorUserId:r.actor_user_id,reason:r.reason,occurredAt:r.occurred_at,
});
export class MissionCompletionService {
 constructor(private readonly db:D1Database,private readonly access:MissionCompletionAccess,
  private readonly clock:()=>Date=()=>new Date()){}
 private async require(ctx:RequestContext,permission:'READ'|'COMPLETE'|'REOPEN',centerId:string){
  if(ctx.actor?.actorType!=='user')return fail('MISSION_COMPLETION_ACTOR_REQUIRED');
  await this.access.authorize(permission,ctx.actor.actorId,centerId);
  return ctx.actor.actorId;
 }
 private async assignment(centerId:string,assignmentId:string):Promise<AssignmentRow>{
  const id=parseCanonicalId<'student_mission_assignment'>(assignmentId);
  const row=await this.db.prepare('SELECT id,center_id,status FROM student_mission_assignments WHERE id=? AND center_id=?')
   .bind(id,centerId).first<AssignmentRow>();
  if(!row)return fail('MISSION_COMPLETION_ASSIGNMENT_NOT_FOUND');
  return row;
 }
 private state(centerId:string,assignmentId:string):Promise<StateRow|null>{
  return this.db.prepare('SELECT * FROM student_mission_execution_states WHERE assignment_id=? AND center_id=?')
   .bind(assignmentId,centerId).first<StateRow>();
 }
 private project(a:AssignmentRow,s:StateRow|null):MissionCompletionProjection{
  const initial=initialMissionExecution();
  return {assignmentId:a.id,centerId:a.center_id,assignmentStatus:a.status,
   executionStatus:s?.status??initial.status,executionVersion:s?.version??initial.version,
   updatedAt:s?.updated_at??null,updatedByUserId:s?.updated_by_user_id??null};
 }
 async get(ctx:RequestContext,centerId:string,assignmentId:string){
  await this.require(ctx,'READ',centerId);
  const a=await this.assignment(centerId,assignmentId);
  return this.project(a,await this.state(centerId,assignmentId));
 }
 async listEvents(ctx:RequestContext,centerId:string,assignmentId:string,limit=50,offset=0):Promise<MissionCompletionEvent[]>{
  await this.require(ctx,'READ',centerId);
  await this.assignment(centerId,assignmentId);
  if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)
   return fail('MISSION_COMPLETION_PAGE_INVALID');
  const found=await this.db.prepare('SELECT * FROM student_mission_completion_events WHERE assignment_id=? AND center_id=? ORDER BY version DESC LIMIT ? OFFSET ?')
   .bind(assignmentId,centerId,limit,offset).all<EventRow>();
  return found.results.map(mapEvent);
 }
 async complete(ctx:RequestContext,centerId:string,assignmentId:string,input:MissionCompletionCommand){
  return this.transition(ctx,centerId,assignmentId,'COMPLETE',input);
 }
 async reopen(ctx:RequestContext,centerId:string,assignmentId:string,input:MissionCompletionCommand){
  return this.transition(ctx,centerId,assignmentId,'REOPEN',input);
 }
 private async transition(ctx:RequestContext,centerId:string,assignmentId:string,
  action:MissionCompletionAction,input:MissionCompletionCommand):Promise<MissionCompletionProjection>{
  const actor=await this.require(ctx,action,centerId);
  const assignment=await this.assignment(centerId,assignmentId);
  validateReplay(input);
  const scope=action==='COMPLETE'?'learning.student_mission.complete':'learning.student_mission.reopen';
  const previous=await replay<{id:string}>(this.db,scope,input);
  if(previous){
   if(previous.id!==assignment.id)return fail('MISSION_COMPLETION_REPLAY_DIFFERENT_ASSIGNMENT');
   return this.project(assignment,await this.state(centerId,assignmentId));
  }
  const current=await this.state(centerId,assignmentId);
  const planned=planMissionCompletion(assignment.status,current?{
   status:current.status,version:current.version,
  }:null,{
   action,source:action==='COMPLETE'?'TOS':'BO',expectedVersion:input.expectedVersion,
    ...(input.reason!==undefined?{reason:input.reason}:{}),
  });
  const at=this.clock().toISOString(),eventId=createCanonicalId<'mission_completion_event'>();
  const source=action==='COMPLETE'?'TOS':'BO';
  // Batch is atomic. No join to Diary and no update to StudentMissionAssignment lifecycle status.
  const change=current
   ?this.db.prepare(`UPDATE student_mission_execution_states SET status=?,version=version+1,
       updated_at=?,updated_by_user_id=? WHERE assignment_id=? AND center_id=?
       AND version=? AND status=? AND EXISTS(
         SELECT 1 FROM student_mission_assignments a
          WHERE a.id=? AND a.center_id=? AND a.status='ASSIGNED')`)
     .bind(planned.statusAfter,at,actor,assignment.id,centerId,planned.expectedVersion,
      planned.statusBefore,assignment.id,centerId)
   :this.db.prepare(`INSERT INTO student_mission_execution_states
       (assignment_id,center_id,status,version,updated_at,updated_by_user_id)
       SELECT a.id,a.center_id,?,1,?,? FROM student_mission_assignments a
        WHERE a.id=? AND a.center_id=? AND a.status='ASSIGNED'`)
     .bind(planned.statusAfter,at,actor,assignment.id,centerId);
  const event=this.db.prepare(`INSERT INTO student_mission_completion_events
    (id,assignment_id,center_id,version,action,source,status_before,status_after,
     actor_user_id,reason,occurred_at)
    SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1 AND EXISTS(
     SELECT 1 FROM student_mission_execution_states s
      WHERE s.assignment_id=? AND s.center_id=? AND s.version=? AND s.status=?)`)
    .bind(eventId,assignment.id,centerId,planned.nextVersion,action,source,
     planned.statusBefore,planned.statusAfter,actor,planned.reason,at,
     assignment.id,centerId,planned.nextVersion,planned.statusAfter);
  const audit=participationAudit(ctx,'learning.student_mission_'+action.toLowerCase(),
   'student_mission_assignment',parseCanonicalId<'student_mission_assignment'>(assignment.id),{
    assignmentId:assignment.id,centerId,action,source,before:planned.statusBefore,
    after:planned.statusAfter,reason:planned.reason,version:planned.nextVersion,eventId,
   },at);
  // The events INSERT is immediately previous statement: changes() MUST be 1.
  // On CAS/duplicate failure the malformed-json guard aborts the whole transaction.
  const guardAudit=this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,
   actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
   SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(
    SELECT 1 FROM student_mission_completion_events
    WHERE id=? AND assignment_id=? AND version=?
   ) THEN ? ELSE json_extract('!', '$') END,?`)
   .bind(audit.id,audit.occurredAt,audit.requestId,audit.actorType,audit.actorId,
    audit.action,audit.subjectType,audit.subjectId,audit.outcome,audit.environment,
    eventId,assignment.id,planned.nextVersion,JSON.stringify(audit.payload),audit.schemaVersion);
  try{
   await new D1AtomicWriter(this.db).commit([
    change,event,guardAudit,receipt(this.db,scope,input,parseCanonicalId<'student_mission_assignment'>(assignment.id),{id:assignment.id,eventId},at),
   ]);
  }catch(error){
   const saved=await replay<{id:string}>(this.db,scope,input);
   if(saved?.id===assignment.id)return this.project(assignment,await this.state(centerId,assignmentId));
   const message=String(error);
   if(/UNIQUE|CHECK|FOREIGN KEY|MISSION_EXECUTION|MISSION_COMPLETION|malformed JSON/.test(message))
    return fail('MISSION_COMPLETION_VERSION_CONFLICT');
   throw error;
  }
  const updated=await this.state(centerId,assignmentId);
  if(updated?.version!==planned.nextVersion||updated.status!==planned.statusAfter)
   return fail('MISSION_COMPLETION_COMMIT_UNVERIFIED');
  return this.project(assignment,updated);
 }
}
