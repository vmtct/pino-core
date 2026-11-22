/** PAP-1254 / PAP-727: optional durable Diary->Mission link, independent of MissionResult. */
import type {RequestContext} from '../../../app/request-context';
import {createCanonicalId,parseCanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {participationAudit} from '../../participation/application/participation-support';
import type {DiaryAccess,DiaryScope} from './path-diary-service';
import {PathDiaryError} from '../domain/path-diary';
import type {TosPathDiaryAuthority} from './tos-path-diary-authority';
import {missionAssignmentDefinitionReadiness,type MissionAssignmentDefinitionEvidence} from './tos-mission-assignment-authority';
import {prepareSubscriptionSpecialtyMissionWriteGuard} from './subscription-specialty-mission-eligibility';

interface ParentRow {
 id:string;center_id:string;student_id:string;teaching_context_key:string;
 path_key:string;running_class_id:string|null;
}
interface LinkRow {
 id:string;diary_id:string;center_id:string;student_profile_id:string;mission_id:string;
 assignment_id:string|null;linked_at:string;linked_by_user_id:string;
 code:string;name:string;mission_status:string;
}
export interface DiaryMissionLink {
 id:string;diaryId:string;missionId:string;missionCode:string;missionName:string;
 missionStatus:string;assignmentId:string|null;linkedAt:string;linkedByUserId:string;
}
export interface DiaryMissionLinkInput {
 missionId:string;assignmentId?:string|null;idempotencyKeyHash:string;
}
const hashPattern=/^[0-9a-f]{64}$/;
function user(ctx:RequestContext):string {
 if(ctx.actor?.actorType!=='user')throw new PathDiaryError('DIARY_LINK_USER_REQUIRED');
 return ctx.actor.actorId;
}
function scope(p:ParentRow):DiaryScope {
 return {centerId:p.center_id,studentId:p.student_id,teachingContextKey:p.teaching_context_key,
  pathKey:p.path_key,runningClassId:p.running_class_id};
}
function project(r:LinkRow):DiaryMissionLink {
 return {id:r.id,diaryId:r.diary_id,missionId:r.mission_id,missionCode:r.code,
  missionName:r.name,missionStatus:r.mission_status,assignmentId:r.assignment_id,
  linkedAt:r.linked_at,linkedByUserId:r.linked_by_user_id};
}
export class PathDiaryMissionLinkService {
 constructor(private readonly db:D1Database,private readonly auth:Pick<DiaryAccess,'authorize'>&Partial<Pick<TosPathDiaryAuthority,'authorizeOccurrence'>>,
  private readonly clock:()=>Date=()=>new Date()){}
 private async parent(ctx:RequestContext,diaryId:string,centerId:string,verb:'READ'|'WRITE'):Promise<ParentRow>{
  user(ctx);
  const p=await this.db.prepare('SELECT id,center_id,student_id,teaching_context_key,path_key,running_class_id FROM learning_path_diaries WHERE id=? AND center_id=?')
   .bind(diaryId,centerId).first<ParentRow>();
  if(!p)throw new PathDiaryError('DIARY_NOT_FOUND');
  await this.auth.authorize(ctx,verb,scope(p));
  return p;
 }
 private async byKey(by:string,key:string):Promise<LinkRow|null>{
  return this.db.prepare('SELECT l.*,m.code,m.name,m.status mission_status FROM learning_path_diary_mission_links l '+
   'JOIN learning_missions m ON m.id=l.mission_id WHERE l.linked_by_user_id=? AND l.idempotency_key=?')
   .bind(by,key).first<LinkRow>();
 }
 private async byMission(diaryId:string,missionId:string):Promise<LinkRow|null>{
  return this.db.prepare('SELECT l.*,m.code,m.name,m.status mission_status FROM learning_path_diary_mission_links l '+
   'JOIN learning_missions m ON m.id=l.mission_id WHERE l.diary_id=? AND l.mission_id=?')
   .bind(diaryId,missionId).first<LinkRow>();
 }
 async list(ctx:RequestContext,diaryId:string,centerId:string):Promise<DiaryMissionLink[]>{
  await this.parent(ctx,diaryId,centerId,'READ');
  const result=await this.db.prepare('SELECT l.*,m.code,m.name,m.status mission_status FROM learning_path_diary_mission_links l '+
   'JOIN learning_missions m ON m.id=l.mission_id WHERE l.diary_id=? AND l.center_id=? ORDER BY l.linked_at,l.id LIMIT 100')
   .bind(diaryId,centerId).all<LinkRow>();
  return result.results.map(project);
 }
 async link(ctx:RequestContext,diaryId:string,centerId:string,input:DiaryMissionLinkInput):Promise<DiaryMissionLink>{
  const by=user(ctx);
  parseCanonicalId<'learning_path_diary'>(diaryId);
  parseCanonicalId<'center'>(centerId);
  parseCanonicalId<'learning_mission'>(input.missionId);
  if(input.assignmentId!=null)parseCanonicalId<'student_mission_assignment'>(input.assignmentId);
  if(!hashPattern.test(input.idempotencyKeyHash))throw new PathDiaryError('DIARY_LINK_IDEMPOTENCY_INVALID');
  const diary=await this.parent(ctx,diaryId,centerId,'WRITE');
  const prior=await this.byKey(by,input.idempotencyKeyHash);
  if(prior){
   if(prior.diary_id!==diaryId||prior.center_id!==centerId||prior.mission_id!==input.missionId||
     (input.assignmentId!=null&&prior.assignment_id!==input.assignmentId))
    throw new PathDiaryError('DIARY_LINK_IDEMPOTENCY_CONFLICT');
   return project(prior);
  }
  const already=await this.byMission(diaryId,input.missionId);
  if(already){
   if(input.assignmentId!=null&&already.assignment_id!==input.assignmentId)
    throw new PathDiaryError('DIARY_LINK_ASSIGNMENT_CONFLICT');
   return project(already);
  }
  // PAP-945 / PAP-1491: new links, including optional assignmentId, need
  // fresh server-projected occurrence scope and the same gate as Mission choices.
  // Existing receipts/links above remain independent of current eligibility.
  if(!this.auth.authorizeOccurrence)throw new PathDiaryError('DIARY_LINK_MISSION_NOT_ELIGIBLE');
  const item=await this.auth.authorizeOccurrence(ctx,'WRITE',scope(diary));
  const occurrence=item.occurrence;
  if(!diary.running_class_id||item.runningClassId!==diary.running_class_id||
   item.teachingContextKey!==diary.teaching_context_key||occurrence.status!=='PROJECTED'||
   occurrence.centerId!==diary.center_id||occurrence.runningClassId!==diary.running_class_id||
   occurrence.pathProgramId!==diary.path_key||
   diary.teaching_context_key!==diary.running_class_id+':'+occurrence.localDate||
   !item.roster.some(s=>s.studentProfileId===diary.student_id&&s.status==='CANDIDATE'))
   throw new PathDiaryError('DIARY_LINK_MISSION_NOT_ELIGIBLE');
  const mission=await this.db.prepare('SELECT status,reconciliation_status,path_program_id,prerequisite_mission_id,prerequisite_code_snapshot FROM learning_missions WHERE id=?')
   .bind(input.missionId).first<MissionAssignmentDefinitionEvidence>();
  if(!missionAssignmentDefinitionReadiness(mission,occurrence.pathProgramId).allowed)
   throw new PathDiaryError('DIARY_LINK_MISSION_NOT_ELIGIBLE');
  const guard=await prepareSubscriptionSpecialtyMissionWriteGuard(this.db,{
   centerId:diary.center_id,studentId:diary.student_id,
   pathProgramId:occurrence.pathProgramId,localDate:occurrence.localDate,
  },input.missionId);
  if(!guard)throw new PathDiaryError('DIARY_LINK_MISSION_NOT_ELIGIBLE');
  const explicitAssignment=input.assignmentId!=null;
  let assignmentId:string|null=input.assignmentId??null;
  if(assignmentId){
   const assignment=await this.db.prepare("SELECT id FROM student_mission_assignments WHERE id=? AND status='ASSIGNED' "+
    "AND center_id=? AND student_profile_id=? AND mission_id=? AND context_key=?")
    .bind(assignmentId,diary.center_id,diary.student_id,input.missionId,diary.teaching_context_key)
    .first<{id:string}>();
   if(!assignment)throw new PathDiaryError('DIARY_LINK_ASSIGNMENT_SCOPE_MISMATCH');
  }else{
   const matching=await this.db.prepare("SELECT id FROM student_mission_assignments WHERE status='ASSIGNED' "+
    "AND center_id=? AND student_profile_id=? AND mission_id=? AND (context_key=? OR context_key='') "+
    "ORDER BY CASE WHEN context_key=? THEN 0 ELSE 1 END,id LIMIT 1")
    .bind(diary.center_id,diary.student_id,input.missionId,diary.teaching_context_key,diary.teaching_context_key)
    .first<{id:string}>();
   assignmentId=matching?.id??null;
  }
  const id=createCanonicalId<'learning_path_diary_mission_link'>();
  const at=this.clock().toISOString();
  const event=participationAudit(ctx,'learning.path_diary_mission_linked',
   'learning_path_diary',parseCanonicalId(diary.id),{missionId:input.missionId,assignmentId,linkId:id},at);
  const insert=explicitAssignment
   ?this.db.prepare('INSERT INTO learning_path_diary_mission_links(id,diary_id,center_id,student_profile_id,mission_id,assignment_id,linked_at,linked_by_user_id,idempotency_key) '+
    "SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM student_mission_assignments WHERE id=? AND status='ASSIGNED' "+
    'AND center_id=? AND student_profile_id=? AND mission_id=? AND context_key=?)')
     .bind(id,diary.id,diary.center_id,diary.student_id,input.missionId,assignmentId,at,by,input.idempotencyKeyHash,
      assignmentId,diary.center_id,diary.student_id,input.missionId,diary.teaching_context_key)
   :this.db.prepare('INSERT INTO learning_path_diary_mission_links(id,diary_id,center_id,student_profile_id,mission_id,assignment_id,linked_at,linked_by_user_id,idempotency_key) VALUES(?,?,?,?,?,?,?,?,?)')
     .bind(id,diary.id,diary.center_id,diary.student_id,input.missionId,assignmentId,at,by,input.idempotencyKeyHash);
  const audit=this.db.prepare('INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) '+
   'SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1')
   .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,
    event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion);
  try{
   await new D1AtomicWriter(this.db).commit([guard,insert,audit]);
  }catch(error){
   // Recheck actual persisted facts after an atomic insert race, never fabricate a receipt.
   const replay=await this.byKey(by,input.idempotencyKeyHash);
   if(replay){
    if(replay.diary_id!==diaryId||replay.center_id!==centerId||replay.mission_id!==input.missionId||
      (input.assignmentId!=null&&replay.assignment_id!==input.assignmentId))
     throw new PathDiaryError('DIARY_LINK_IDEMPOTENCY_CONFLICT');
    return project(replay);
   }
   const duplicate=await this.byMission(diaryId,input.missionId);
   if(duplicate&&(!input.assignmentId||duplicate.assignment_id===input.assignmentId))return project(duplicate);
   if(/integer overflow/i.test(String(error)))throw new PathDiaryError('DIARY_LINK_MISSION_NOT_ELIGIBLE');
   if(/DIARY_LINK_|UNIQUE constraint|FOREIGN KEY constraint/.test(String(error)))
    throw new PathDiaryError('DIARY_LINK_CONCURRENT_CONFLICT');
   throw error;
  }
  const saved=await this.byMission(diaryId,input.missionId);
  if(!saved&&explicitAssignment)throw new PathDiaryError('DIARY_LINK_ASSIGNMENT_SCOPE_MISMATCH');
  if(!saved)throw new PathDiaryError('DIARY_LINK_COMMIT_MISSING');
  return project(saved);
 }
}
