/** PAP-724 V18b Core writer: additive Path Diary truth, never Session/fee/PLS. */
import type {RequestContext} from '../../../app/request-context';
import {createCanonicalId,type CanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {
 registerPathDiary,savePathDiaryDraft,appendPathMission,closePathDiary,PathDiaryError,
 type PathDiary,type NewPathDiary,type MissionCompletion,
} from '../domain/path-diary';

interface DiaryRow {
 subscription_id?:string|null;
 id:string;center_id:string;student_id:string;teaching_context_key:string;path_key:string;running_class_id:string|null;
 status:'REGISTERED'|'CLOSED';interest:number|null;notes:string|null;difficulty:string|null;
 draft_saved_at:string|null;draft_saved_by_user_id:string|null;registered_at:string;registered_by_user_id:string;closed_at:string|null;closed_by_user_id:string|null;updated_at:string;version:number;
}
interface ChildRow {
 id:string;mission_id:string|null;mission_code_snapshot:string;mission_name_snapshot:string;
 completed:number|null;outcome_saved_at:string|null;ordinal:number;
}
export interface DiaryScope {
 centerId:string;studentId:string;teachingContextKey:string;pathKey:string;runningClassId?:string|null;
}
export interface DiaryOccurrenceQuery extends DiaryScope {runningClassId:string}
export interface DiaryOccurrenceResolution {
 state:'NOT_FOUND'|'REGISTERED'|'ALREADY_SUBMITTED';diary:PathDiary|null;
}
export interface DiaryAccess {
 authorize(ctx:RequestContext,verb:'READ'|'WRITE',scope:DiaryScope):Promise<void>;
 /** MUST count authenticated, confirmed private-R2 references; never trust the client. */
 countConfirmedEvidence(ctx:RequestContext,diaryId:string,scope:DiaryScope):Promise<number>;
 resolveMission(ctx:RequestContext,scope:DiaryScope,requested:NonNullable<NewPathDiary['mission']>):Promise<NonNullable<NewPathDiary['mission']>>;
 /** Optional atomic catalog fence supplied by the canonical TOS writer. */
 prepareNewMissionGuard?(scope:DiaryScope,mission:NonNullable<NewPathDiary['mission']>):D1PreparedStatement;
}
export interface DiaryCommand {idempotencyKeyHash:string;requestFingerprint:string}
export interface DiaryRegister extends DiaryCommand,DiaryScope {mission?:NonNullable<NewPathDiary['mission']>}
export interface DiaryDraft extends DiaryCommand {
 expectedVersion:number;outcomes:Record<string,MissionCompletion>;
 interest?:number|null;notes?:string|null;difficulty?:string|null;
}
export interface DiaryAppend extends DiaryCommand {expectedVersion:number;mission:NonNullable<NewPathDiary['mission']>}
export interface DiaryClose extends DiaryCommand {expectedVersion:number;interest:number;notes:string;difficulty?:string|null}

function actor(ctx:RequestContext):string {
 if(ctx.actor?.actorType!=='user')throw new PathDiaryError('DIARY_USER_ACTOR_REQUIRED');
 return ctx.actor.actorId;
}
function scopeOf(r:DiaryRow):DiaryScope {
 return {centerId:r.center_id,studentId:r.student_id,teachingContextKey:r.teaching_context_key,
  pathKey:r.path_key,runningClassId:r.running_class_id};
}
function mapped(r:DiaryRow,children:ChildRow[]):PathDiary {
 return {id:r.id,studentId:r.student_id,teachingContextKey:r.teaching_context_key,pathKey:r.path_key,
  status:r.status,interest:r.interest,notes:r.notes,difficulty:r.difficulty,
  centerId:r.center_id,runningClassId:r.running_class_id,registeredAt:r.registered_at,registeredByUserId:r.registered_by_user_id,
  draftSavedAt:r.draft_saved_at,draftSavedByUserId:r.draft_saved_by_user_id,
  closedAt:r.closed_at,closedByUserId:r.closed_by_user_id,updatedAt:r.updated_at,
  draftSavedVersion:r.draft_saved_at?r.version:null,version:r.version,
  missions:children.map(c=>({id:c.id,missionId:c.mission_id,code:c.mission_code_snapshot,name:c.mission_name_snapshot,
   completed:c.completed===null?null:c.completed===1,outcomeSavedVersion:c.outcome_saved_at?r.version:null}))};
}
function guard(db:D1Database,ctx:RequestContext,id:string,action:string,version:number,at:string):D1PreparedStatement {
 const ev=participationAudit(ctx,action,'learning_path_diary',id as CanonicalId,{version},at);
 return db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) "+
 "SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS (SELECT 1 FROM learning_path_diaries WHERE id=? AND version=? AND updated_at=?) "+
 "THEN ? ELSE json_extract('!','$') END,?").bind(
 ev.id,ev.occurredAt,ev.requestId,ev.actorType,ev.actorId,ev.action,ev.subjectType,ev.subjectId,ev.outcome,ev.environment,
 id,version,at,JSON.stringify(ev.payload),ev.schemaVersion);
}
export class PathDiaryService {
 constructor(private readonly db:D1Database,private readonly auth:DiaryAccess,private readonly clock:()=>Date=()=>new Date()){}
 private async raw(id:string,centerId:string):Promise<DiaryRow|null> {
  return this.db.prepare('SELECT * FROM learning_path_diaries WHERE id=? AND center_id=?').bind(id,centerId).first<DiaryRow>();
 }
 private async byOccurrence(scope:DiaryOccurrenceQuery|DiaryScope):Promise<DiaryRow|null> {
  return this.db.prepare('SELECT * FROM learning_path_diaries WHERE student_id=? AND teaching_context_key=? AND path_key=?')
   .bind(scope.studentId,scope.teachingContextKey,scope.pathKey.toLowerCase()).first<DiaryRow>();
 }
 private exactOccurrence(row:DiaryRow,scope:DiaryOccurrenceQuery|DiaryScope):boolean {
  return row.center_id===scope.centerId&&row.running_class_id===(scope.runningClassId??null);
 }
 private async hydrate(row:DiaryRow):Promise<PathDiary> {
  const m=await this.db.prepare('SELECT * FROM learning_path_diary_missions WHERE diary_id=? ORDER BY ordinal,id').bind(row.id).all<ChildRow>();
  return mapped(row,m.results);
 }
 async get(ctx:RequestContext,id:string,centerId:string,includeAllocation=false):Promise<(PathDiary & {subscriptionLinked?:boolean})|null> {
  actor(ctx);const r=await this.raw(id,centerId);if(!r)return null;
  await this.auth.authorize(ctx,'READ',scopeOf(r));
  const diary=await this.hydrate(r);
  if(!includeAllocation||r.subscription_id===undefined)return diary;
  return {...diary,subscriptionLinked:r.subscription_id!==null};
 }
 async resolveByOccurrence(ctx:RequestContext,input:DiaryOccurrenceQuery):Promise<DiaryOccurrenceResolution> {
  actor(ctx);await this.auth.authorize(ctx,'READ',input);
  const row=await this.byOccurrence(input);
  if(!row||!this.exactOccurrence(row,input))return {state:'NOT_FOUND',diary:null};
  const diary=await this.hydrate(row);
  return {state:row.status==='CLOSED'?'ALREADY_SUBMITTED':'REGISTERED',diary};
 }

 /** Read-only lost-ACK reconciliation for the exact original Register command.
  * It queries only the source receipt; no Register, new receipt, audit or retry is issued.
  * replay() validates the original request fingerprint before returning the subject ID.
  */
 async findRegisterReceipt(ctx:RequestContext,input:DiaryRegister):Promise<PathDiary|null>{
  actor(ctx);validateReplay(input);
  const previous=await replay<{id:string}>(this.db,'learning.path_diary.register',input);
  if(!previous)return null;
  const diary=await this.get(ctx,previous.id,input.centerId);
  if(!diary)return null;
  if(diary.centerId!==input.centerId||diary.studentId!==input.studentId||
    diary.runningClassId!==(input.runningClassId??null)||
    diary.teachingContextKey!==input.teachingContextKey||diary.pathKey.toLowerCase()!==input.pathKey.toLowerCase())
   throw new PathDiaryError('DIARY_REGISTER_RECEIPT_SCOPE_MISMATCH');
  return diary;
 }
 private async current(ctx:RequestContext,id:string,centerId:string) {
  const r=await this.raw(id,centerId);if(!r)throw new PathDiaryError('DIARY_NOT_FOUND');
  await this.auth.authorize(ctx,'WRITE',scopeOf(r));
  const m=await this.db.prepare('SELECT * FROM learning_path_diary_missions WHERE diary_id=? ORDER BY ordinal,id').bind(id).all<ChildRow>();
  return {row:r,diary:mapped(r,m.results)};
 }
 private async saved(ctx:RequestContext,id:string,centerId:string):Promise<PathDiary> {
  const d=await this.get(ctx,id,centerId);if(!d)throw new PathDiaryError('DIARY_COMMIT_MISSING');return d;
 }
 private async savedRegister(ctx:RequestContext,id:string,input:DiaryRegister):Promise<PathDiary> {
  const diary=await this.saved(ctx,id,input.centerId);
  if(diary.studentId!==input.studentId||diary.runningClassId!==(input.runningClassId??null)||
   diary.teachingContextKey!==input.teachingContextKey||diary.pathKey.toLowerCase()!==input.pathKey.toLowerCase())
   throw new PathDiaryError('DIARY_REGISTER_RECEIPT_SCOPE_MISMATCH');
  return diary;
 }
 /** PAP-2275 · [BE] Path Diary resolve-by-occurrence + safe register reuse.
  * Reuse does not mutate the Diary row: a guarded receipt and audit event record this command.
  */
 private async reuseRegistered(ctx:RequestContext,row:DiaryRow,input:DiaryRegister,key:string):Promise<PathDiary> {
  if(!this.exactOccurrence(row,input))throw new PathDiaryError('DIARY_NOT_FOUND');
  if(row.status==='CLOSED')throw new PathDiaryError('DIARY_ALREADY_SUBMITTED');
  const at=this.clock().toISOString();
  const event=participationAudit(ctx,'learning.path_diary_reused','learning_path_diary',
   row.id as CanonicalId,{studentId:row.student_id,teachingContextKey:row.teaching_context_key,
    pathKey:row.path_key,version:row.version},at);
  try{
   await new D1AtomicWriter(this.db).commit([
    this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) "+
     "SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM learning_path_diaries WHERE id=? AND center_id=? AND student_id=? "+
     "AND teaching_context_key=? AND path_key=? AND running_class_id IS ? AND status='REGISTERED' AND version=?)")
     .bind(createCanonicalId<'command_receipt'>(),'learning.path_diary.register',input.idempotencyKeyHash,
      input.requestFingerprint,row.id,JSON.stringify({id:row.id}),at,row.id,input.centerId,input.studentId,
      input.teachingContextKey,input.pathKey.toLowerCase(),input.runningClassId??null,row.version),
    this.db.prepare('INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) '+
     'SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1')
     .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,
      event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion),
   ]);
  }catch(error){
   const prior=await replay<{id:string}>(this.db,key,input);
   if(prior)return this.savedRegister(ctx,prior.id,input);
   if(/UNIQUE constraint/.test(String(error))){
    const current=await this.byOccurrence(input);
    if(!current)throw new PathDiaryError('DIARY_CONCURRENT_CONFLICT');
    if(!this.exactOccurrence(current,input))throw new PathDiaryError('DIARY_NOT_FOUND');
    if(current.status==='CLOSED')throw new PathDiaryError('DIARY_ALREADY_SUBMITTED');
    throw new PathDiaryError('DIARY_CONCURRENT_CONFLICT');
   }
   throw error;
  }
  const prior=await replay<{id:string}>(this.db,key,input);
  if(prior)return this.savedRegister(ctx,prior.id,input);
  const current=await this.byOccurrence(input);
  if(current&&!this.exactOccurrence(current,input))throw new PathDiaryError('DIARY_NOT_FOUND');
  if(current?.status==='CLOSED')throw new PathDiaryError('DIARY_ALREADY_SUBMITTED');
  throw new PathDiaryError('DIARY_CONCURRENT_CONFLICT');
 }
 private async write(ctx:RequestContext,id:string,centerId:string,key:string,input:DiaryCommand,statements:D1PreparedStatement[]):Promise<PathDiary> {
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){
   const previous=await replay<{id:string}>(this.db,key,input);
   if(previous)return this.saved(ctx,previous.id,centerId);
   if(String(error).includes('UNIQUE constraint'))throw new PathDiaryError('DIARY_DUPLICATE');
   if(String(error).includes('PATH_DIARY_')||String(error).includes('malformed JSON'))
    throw new PathDiaryError('DIARY_CONCURRENT_CONFLICT');
   throw error;
  }
  return this.saved(ctx,id,centerId);
 }
 async register(ctx:RequestContext,input:DiaryRegister):Promise<PathDiary> {
  const by=actor(ctx);validateReplay(input);
  await this.auth.authorize(ctx,'WRITE',input);
  const key='learning.path_diary.register';
  const prior=await replay<{id:string}>(this.db,key,input);if(prior)return this.savedRegister(ctx,prior.id,input);
  const existing=await this.byOccurrence(input);
  if(existing)return this.reuseRegistered(ctx,existing,input,key);
  const id=createCanonicalId<'learning_path_diary'>(),childId=createCanonicalId<'learning_path_diary_mission'>();
  const verifiedMission=input.mission?await this.auth.resolveMission(ctx,input,input.mission):null;
  const item=registerPathDiary({...input,id,...(verifiedMission?{mission:{...verifiedMission,id:childId}}:{})});
  const at=this.clock().toISOString();
  const statements:D1PreparedStatement[]=[
   this.db.prepare('INSERT INTO learning_path_diaries(id,center_id,student_id,teaching_context_key,path_key,running_class_id,registered_at,registered_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind(id,input.centerId,item.studentId,item.teachingContextKey,item.pathKey,input.runningClassId??null,at,by,at,at),
  ];
  // Legacy Mission snapshots are optional for historic readers; Diary observation truth does not depend on one.
  const mission=item.missions[0];
  if(verifiedMission&&this.auth.prepareNewMissionGuard)statements.push(this.auth.prepareNewMissionGuard(input,verifiedMission));
  if(mission)statements.push(this.db.prepare('INSERT INTO learning_path_diary_missions(id,diary_id,mission_id,mission_code_snapshot,mission_name_snapshot,ordinal,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,?,1,?,?)')
    .bind(childId,id,mission.missionId,mission.code,mission.name,at,by));
  statements.push(
   new AuditRepository(this.db).prepareAppend(participationAudit(ctx,'learning.path_diary_registered','learning_path_diary',
    id,{studentId:item.studentId,teachingContextKey:item.teachingContextKey,pathKey:item.pathKey},at)),
   receipt(this.db,key,input,id,{id},at),
  );
  try{
   return await this.write(ctx,id,input.centerId,key,input,statements);
  }catch(error){
   if(!(error instanceof PathDiaryError)||error.code!=='DIARY_DUPLICATE')throw error;
   const raced=await this.byOccurrence(input);
   if(!raced)throw new PathDiaryError('DIARY_CONCURRENT_CONFLICT');
   if(!this.exactOccurrence(raced,input))throw new PathDiaryError('DIARY_NOT_FOUND');
   return this.reuseRegistered(ctx,raced,input,key);
  }
 }
 async saveDraft(ctx:RequestContext,id:string,centerId:string,input:DiaryDraft):Promise<PathDiary> {
  actor(ctx);validateReplay(input);
  const {diary}=await this.current(ctx,id,centerId);const key='learning.path_diary.save_draft';
  const prior=await replay<{id:string}>(this.db,key,input);if(prior)return this.saved(ctx,prior.id,centerId);
  const next=savePathDiaryDraft(diary,input.expectedVersion,input.outcomes,{
   ...(input.interest===undefined?{}:{interest:input.interest}),
   ...(input.notes===undefined?{}:{notes:input.notes}),
   ...(input.difficulty===undefined?{}:{difficulty:input.difficulty}),
  });
  const at=this.clock().toISOString(),by=actor(ctx);
  const statements:D1PreparedStatement[]=[
   this.db.prepare("UPDATE learning_path_diaries SET interest=?,notes=?,difficulty=?,draft_saved_at=?,draft_saved_by_user_id=?,updated_at=?,version=version+1 WHERE id=? AND center_id=? AND status='REGISTERED' AND version=?")
    .bind(next.interest,next.notes,next.difficulty,at,by,at,id,centerId,diary.version),
   guard(this.db,ctx,id,'learning.path_diary_draft_saved',next.version,at),
  ];
  for(const m of next.missions)if(Object.prototype.hasOwnProperty.call(input.outcomes,m.id)){
   statements.push(this.db.prepare('UPDATE learning_path_diary_missions SET completed=?,outcome_saved_at=?,outcome_saved_by_user_id=? WHERE id=? AND diary_id=?')
    .bind(m.completed===null?null:m.completed?1:0,m.completed===null?null:at,m.completed===null?null:by,m.id,id));
  }
  statements.push(receipt(this.db,key,input,id as CanonicalId,{id},at));
  return this.write(ctx,id,centerId,key,input,statements);
 }
 async append(ctx:RequestContext,id:string,centerId:string,input:DiaryAppend):Promise<PathDiary> {
  actor(ctx);validateReplay(input);
  const {diary,row}=await this.current(ctx,id,centerId);const key='learning.path_diary.append';
  const prior=await replay<{id:string}>(this.db,key,input);if(prior)return this.saved(ctx,prior.id,centerId);
  const verifiedMission=await this.auth.resolveMission(ctx,scopeOf(row),input.mission);
  const entryId=createCanonicalId<'learning_path_diary_mission'>();
  const next=appendPathMission(diary,input.expectedVersion,{...verifiedMission,id:entryId});
  const mission=next.missions.at(-1)!,at=this.clock().toISOString(),by=actor(ctx);
  return this.write(ctx,id,centerId,key,input,[
   this.db.prepare("UPDATE learning_path_diaries SET version=version+1,updated_at=? WHERE id=? AND center_id=? AND status='REGISTERED' AND version=?").bind(at,id,centerId,diary.version),
   guard(this.db,ctx,id,'learning.path_diary_mission_appended',next.version,at),
   ...(this.auth.prepareNewMissionGuard?[this.auth.prepareNewMissionGuard(scopeOf(row),verifiedMission)]:[]),
   this.db.prepare('INSERT INTO learning_path_diary_missions(id,diary_id,mission_id,mission_code_snapshot,mission_name_snapshot,ordinal,assigned_at,assigned_by_user_id) VALUES(?,?,?,?,?,?,?,?)')
    .bind(entryId,id,mission.missionId,mission.code,mission.name,next.missions.length,at,by),
   receipt(this.db,key,input,id as CanonicalId,{id},at),
  ]);
 }
 async close(ctx:RequestContext,id:string,centerId:string,input:DiaryClose):Promise<PathDiary> {
  actor(ctx);validateReplay(input);
  const {row,diary}=await this.current(ctx,id,centerId);const key='learning.path_diary.close';
  const prior=await replay<{id:string}>(this.db,key,input);if(prior)return this.saved(ctx,prior.id,centerId);
  const evidence=await this.auth.countConfirmedEvidence(ctx,id,scopeOf(row));
  const next=closePathDiary(diary,input.expectedVersion,{...input,confirmedEvidenceCount:evidence});
  const at=this.clock().toISOString(),by=actor(ctx);
  return this.write(ctx,id,centerId,key,input,[
   this.db.prepare("UPDATE learning_path_diaries SET status='CLOSED',interest=?,notes=?,difficulty=?,closed_at=?,closed_by_user_id=?,version=version+1,updated_at=? WHERE id=? AND center_id=? AND status='REGISTERED' AND version=?")
    .bind(next.interest,next.notes,next.difficulty,at,by,at,id,centerId,diary.version),
   guard(this.db,ctx,id,'learning.path_diary_closed',next.version,at),
   receipt(this.db,key,input,id as CanonicalId,{id},at),
  ]);
 }
}
