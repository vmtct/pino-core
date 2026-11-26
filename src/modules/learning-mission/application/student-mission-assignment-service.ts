import type {RequestContext} from '../../../app/request-context';
import {createCanonicalId,parseCanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {normalizeAssignmentInput,normalizeAssignmentChange,StudentMissionAssignmentError,
 type AssignmentInput,type AssignmentChange,type StudentMissionAssignmentRecord} from '../domain/student-mission-assignment';

interface Row {
 id:string;center_id:string;student_profile_id:string;mission_id:string;mission_code_snapshot:string;
 mission_name_snapshot:string;context_key:string;context_label:string|null;status:'ASSIGNED'|'CANCELLED';
 assigned_at:string;assigned_by_user_id:string;updated_at:string;updated_by_user_id:string;
 cancelled_at:string|null;cancelled_reason:string|null;version:number;
}
const map=(r:Row):StudentMissionAssignmentRecord=>({
 id:r.id,centerId:r.center_id,studentId:r.student_profile_id,missionId:r.mission_id,
 missionCodeSnapshot:r.mission_code_snapshot,missionNameSnapshot:r.mission_name_snapshot,
 contextKey:r.context_key,contextLabel:r.context_label,status:r.status,assignedAt:r.assigned_at,
 assignedByUserId:r.assigned_by_user_id,updatedAt:r.updated_at,updatedByUserId:r.updated_by_user_id,
 cancelledAt:r.cancelled_at,cancelledReason:r.cancelled_reason,version:r.version,
});
const fail=(code:string):never=>{throw new StudentMissionAssignmentError(code);};
export interface StudentMissionAssignmentAccess {
 authorize(permission:'READ'|'MANAGE',actorUserId:string,centerId:string):Promise<void>;
 /** Source transport can enforce new-selection policy after a verified replay. */
 authorizeNewAssignment?(missionId:string):Promise<D1PreparedStatement>;
}
export interface AssignmentCommand {idempotencyKeyHash:string;requestFingerprint:string}
function guardedAssignmentAudit(db:D1Database,event:ReturnType<typeof participationAudit>,id:string,version:number,updatedAt:string):D1PreparedStatement{
 return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
 SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(
 SELECT 1 FROM student_mission_assignments WHERE id=? AND version=? AND updated_at=?
 ) THEN ? ELSE json_extract('!', '$') END,?`).bind(
 event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,
 event.subjectType,event.subjectId,event.outcome,event.environment,id,version,updatedAt,
 JSON.stringify(event.payload),event.schemaVersion);
}
/** PAP-1208: Core-only application service; transport/ACL wire-up is a separately verified step. */
export class StudentMissionAssignmentService {
 constructor(private readonly db:D1Database,private readonly access:StudentMissionAssignmentAccess,
 private readonly clock:()=>Date=()=>new Date()){}
 private async require(ctx:RequestContext,permission:'READ'|'MANAGE',centerId:string){
  if(ctx.actor?.actorType!=='user')return fail('MISSION_ASSIGNMENT_ACTOR_REQUIRED');
  await this.access.authorize(permission,ctx.actor.actorId,centerId);
  return ctx.actor.actorId;
 }
 private async raw(centerId:string,id:string):Promise<Row|null>{
  return this.db.prepare('SELECT * FROM student_mission_assignments WHERE id=? AND center_id=?')
   .bind(id,centerId).first<Row>();
 }
 async get(ctx:RequestContext,centerId:string,id:string){
  await this.require(ctx,'READ',centerId);
  const row=await this.raw(centerId,id);return row?map(row):null;
 }
 async list(ctx:RequestContext,centerId:string,filters:{
  studentId?:string;missionId?:string;status?:'ASSIGNED'|'CANCELLED';limit?:number;offset?:number
 }={}):Promise<StudentMissionAssignmentRecord[]>{
  await this.require(ctx,'READ',centerId);
  const limit=filters.limit??50,offset=filters.offset??0;
  if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0)
   return fail('MISSION_ASSIGNMENT_PAGE_INVALID');
  const cond=['center_id=?'],params:unknown[]=[centerId];
  if(filters.studentId){cond.push('student_profile_id=?');params.push(filters.studentId);}
  if(filters.missionId){cond.push('mission_id=?');params.push(filters.missionId);}
  if(filters.status){if(!['ASSIGNED','CANCELLED'].includes(filters.status))return fail('MISSION_ASSIGNMENT_STATUS_INVALID');
   cond.push('status=?');params.push(filters.status);}
  const rows=await this.db.prepare('SELECT * FROM student_mission_assignments WHERE '+cond.join(' AND ')+
   ' ORDER BY assigned_at DESC,id DESC LIMIT ? OFFSET ?').bind(...params,limit,offset).all<Row>();
  return rows.results.map(map);
 }
 async create(ctx:RequestContext,input:AssignmentInput&AssignmentCommand):Promise<StudentMissionAssignmentRecord>{
  const data=normalizeAssignmentInput(input),actor=await this.require(ctx,'MANAGE',data.centerId);
  validateReplay(input);const scope='learning.student_mission.assign';
  const previous=await replay<{id:string}>(this.db,scope,input);
  if(previous){const row=await this.raw(data.centerId,previous.id);if(!row)return fail('MISSION_ASSIGNMENT_REPLAY_NOT_FOUND');return map(row);}
  const guard=await this.access.authorizeNewAssignment?.(data.missionId);
  const id=createCanonicalId<'student_mission_assignment'>(),at=this.clock().toISOString();
  // Hard local invariant: Center affiliation and active Mission are checked by D1 triggers
  // in the SAME atomic write as audit and idempotency receipt.
  const sql=`INSERT INTO student_mission_assignments
   (id,center_id,student_profile_id,mission_id,mission_code_snapshot,mission_name_snapshot,
    context_key,context_label,status,assigned_at,assigned_by_user_id,updated_at,updated_by_user_id,version)
   SELECT ?,?,?,?,?,?,?,?,'ASSIGNED',?,?,?, ?,1
   FROM learning_missions m WHERE m.id=? AND m.status='ACTIVE' AND (m.category IS NULL OR m.category='PINO Afterschool')`;
  const definition=await this.db.prepare("SELECT code,name FROM learning_missions WHERE id=? AND status=? AND (category IS NULL OR category='PINO Afterschool')")
   .bind(data.missionId,'ACTIVE').first<{code:string;name:string}>();
  if(!definition)return fail('MISSION_ASSIGNMENT_MISSION_UNAVAILABLE');
  const statements=[
   ...(guard?[guard]:[]),
   this.db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM learning_missions WHERE id=? AND status='ACTIVE' AND (category IS NULL OR category='PINO Afterschool')) THEN 1 ELSE abs(-9223372036854775808) END AS classroom_mission_guard").bind(data.missionId),
   this.db.prepare(sql).bind(id,data.centerId,data.studentId,data.missionId,definition.code,definition.name,
    data.contextKey,data.contextLabel,at,actor,at,actor,data.missionId),
   guardedAssignmentAudit(this.db,participationAudit(ctx,'learning.student_mission_assigned',
    'student_mission_assignment',id,{studentId:data.studentId,missionId:data.missionId,centerId:data.centerId},at),
    id,1,at),
   receipt(this.db,scope,input,id,{id},at)
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(e){
   const earlier=await replay<{id:string}>(this.db,scope,input);
   if(earlier){const row=await this.raw(data.centerId,earlier.id);if(row)return map(row);}
   const msg=String(e);
   if(/integer overflow/i.test(msg))return fail('MISSION_ASSIGNMENT_MISSION_UNAVAILABLE');
   if(msg.includes('idx_student_mission_one_active')||msg.includes('UNIQUE constraint failed: student_mission_assignments'))
    return fail('MISSION_ASSIGNMENT_DUPLICATE_ACTIVE');
   if(msg.includes('MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH'))return fail('MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH');
   if(msg.includes('MISSION_ASSIGNMENT_MISSION_INACTIVE')||msg.includes('MISSION_ASSIGNMENT_SNAPSHOT_MISMATCH'))
    return fail('MISSION_ASSIGNMENT_MISSION_UNAVAILABLE');
   throw e;
  }
  const result=await this.raw(data.centerId,id);
  if(!result)return fail('MISSION_ASSIGNMENT_COMMIT_UNVERIFIED');return map(result);
 }
 async update(ctx:RequestContext,centerId:string,id:string,input:AssignmentChange&AssignmentCommand){
  return this.change(ctx,centerId,id,input,'UPDATE');
 }
 async cancel(ctx:RequestContext,centerId:string,id:string,input:AssignmentChange&AssignmentCommand){
  return this.change(ctx,centerId,id,input,'CANCEL');
 }
 private async change(ctx:RequestContext,centerId:string,id:string,input:AssignmentChange&AssignmentCommand,op:'UPDATE'|'CANCEL'){
  const actor=await this.require(ctx,'MANAGE',centerId);
  const assignmentId=parseCanonicalId<'student_mission_assignment'>(id);
  validateReplay(input);const data=normalizeAssignmentChange(input);
  if(op==='CANCEL'&&!data.cancelReason)return fail('MISSION_ASSIGNMENT_CANCEL_REASON_REQUIRED');
  const scope='learning.student_mission.'+op.toLowerCase();
  const earlier=await replay<{id:string}>(this.db,scope,input);
  if(earlier){const row=await this.raw(centerId,earlier.id);if(!row)return fail('MISSION_ASSIGNMENT_REPLAY_NOT_FOUND');return map(row);}
  const existing=await this.raw(centerId,id);
  if(!existing)return fail('MISSION_ASSIGNMENT_NOT_FOUND');
  if(existing.version!==data.expectedVersion)return fail('MISSION_ASSIGNMENT_VERSION_CONFLICT');
  if(existing.status!=='ASSIGNED')return fail('MISSION_ASSIGNMENT_TERMINAL');
  const at=this.clock().toISOString(),next=existing.version+1;
  const changedLabel=op==='UPDATE'?data.contextLabel:existing.context_label;
  const sql=`UPDATE student_mission_assignments SET context_label=?, status=?, updated_at=?,
   updated_by_user_id=?, cancelled_at=?, cancelled_reason=?,version=version+1
   WHERE id=? AND center_id=? AND version=? AND status='ASSIGNED'`;
  const statements=[
   this.db.prepare(sql).bind(changedLabel,op==='CANCEL'?'CANCELLED':'ASSIGNED',at,actor,
    op==='CANCEL'?at:null,op==='CANCEL'?data.cancelReason:null,id,centerId,existing.version),
   guardedAssignmentAudit(this.db,participationAudit(ctx,
    op==='CANCEL'?'learning.student_mission_cancelled':'learning.student_mission_updated',
    'student_mission_assignment',assignmentId,{before:map(existing),contextLabel:changedLabel,reason:data.cancelReason},at),id,next,at),
   receipt(this.db,scope,input,assignmentId,{id},at)
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(e){
   const retry=await replay<{id:string}>(this.db,scope,input);
   if(retry){const row=await this.raw(centerId,retry.id);if(row)return map(row);}
   if(String(e).includes('malformed JSON')||String(e).includes('VERSION')||
     String(e).includes('TERMINAL'))return fail('MISSION_ASSIGNMENT_VERSION_CONFLICT');
   throw e;
  }
  const updated=await this.raw(centerId,id);
  if(!updated||updated.version!==next)return fail('MISSION_ASSIGNMENT_COMMIT_UNVERIFIED');
  return map(updated);
 }
}
