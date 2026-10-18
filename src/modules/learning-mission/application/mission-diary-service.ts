import type {RequestContext} from '../../../app/request-context';
import {createCanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {diaryLogicalKey} from '../domain/classroom-diary-transition';
export class MissionDiaryError extends Error{constructor(readonly code:string){super(code);this.name='MissionDiaryError';}}
export interface DiaryCommand{idempotencyKeyHash:string;requestFingerprint:string;}
export interface RegisterDiary extends DiaryCommand{
 studentId:string;teachingContextKey:string;missionCodeSnapshot:string;missionNameSnapshot:string;missionId?:string|null;
 sessionId?:string|null;runningClassId?:string|null;sessionParticipationId?:string|null;learningOwnerStaffId?:string|null;
}
export interface CloseDiary extends DiaryCommand{expectedVersion:number;missionCompleted:boolean;interest?:number|null;notes?:string|null;}
export interface DiaryRow{id:string;student_id:string;teaching_context_key:string;mission_code_snapshot:string;mission_name_snapshot:string;
 status:'REGISTERED'|'CLOSED';mission_completed:0|1|null;version:number;registered_at:string;closed_at:string|null;interest:number|null;notes:string|null;}
export interface DiaryAuthority{authorize(actorId:string,studentId:string,action:'READ'|'REGISTER'|'CLOSE'):Promise<void>;}
export class MissionDiaryService{
 constructor(private readonly db:D1Database,private readonly authority:DiaryAuthority,private readonly clock:()=>Date=()=>new Date()){}
 private actor(ctx:RequestContext){if(ctx.actor?.actorType!=='user')throw new MissionDiaryError('DIARY_ACTOR_REQUIRED');return ctx.actor.actorId;}
 private async row(id:string){return this.db.prepare('SELECT * FROM learning_mission_diaries WHERE id=?').bind(id).first<DiaryRow>();}
 async get(ctx:RequestContext,id:string){const r=await this.row(id);if(!r)return null;await this.authority.authorize(this.actor(ctx),r.student_id,'READ');return r;}
 async register(ctx:RequestContext,input:RegisterDiary):Promise<DiaryRow>{
  const actor=this.actor(ctx);validateReplay(input);
  if(typeof input.studentId!=='string'||typeof input.teachingContextKey!=='string'||typeof input.missionCodeSnapshot!=='string')throw new MissionDiaryError('DIARY_IDENTITY_REQUIRED');
  diaryLogicalKey(input);
  const name=input.missionNameSnapshot?.trim(),code=input.missionCodeSnapshot.trim().toUpperCase(),key=input.teachingContextKey.trim();
  if(!name||name.length>160||key.length>160)throw new MissionDiaryError('DIARY_SHAPE_INVALID');
  await this.authority.authorize(actor,input.studentId,'REGISTER');
  const scope='learning.diary.register',prior=await replay<{id:string}>(this.db,scope,input);
  if(prior){const r=await this.row(prior.id);if(!r)throw new MissionDiaryError('DIARY_REPLAY_MISSING');return r;}
  const id=createCanonicalId<'learning_diary'>(),at=this.clock().toISOString();
  const diagnostics=JSON.stringify(['SESSION_UNRESOLVED','PARTICIPATION_UNRESOLVED']);
  const write=this.db.prepare(`INSERT INTO learning_mission_diaries(id,student_id,teaching_context_key,mission_id,mission_code_snapshot,mission_name_snapshot,status,session_id,running_class_id,session_participation_id,learning_owner_staff_id,reconciliation_status,reconciliation_diagnostics_json,registered_at,registered_by_user_id,created_at,updated_at)
 VALUES(?,?,?,?,?,?,'REGISTERED',?,?,?,?,'PENDING',?,?,?,?,?)`).bind(id,input.studentId.trim(),key,input.missionId??null,code,name,input.sessionId??null,input.runningClassId??null,input.sessionParticipationId??null,input.learningOwnerStaffId??null,diagnostics,at,actor,at,at);
  const statements=[write,new AuditRepository(this.db).prepareAppend(participationAudit(ctx,'learning.diary_registered','learning_diary',id,{studentId:input.studentId,teachingContextKey:key,missionCode:code},at)),receipt(this.db,scope,input,id,{id},at)];
  try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){const old=await replay<{id:string}>(this.db,scope,input);if(old){const r=await this.row(old.id);if(r)return r;}if(String(error).includes('UNIQUE'))throw new MissionDiaryError('DIARY_ALREADY_REGISTERED');throw error;}
  const r=await this.row(id);if(!r)throw new MissionDiaryError('DIARY_COMMIT_UNVERIFIED');return r;
 }
 async close(ctx:RequestContext,id:string,input:CloseDiary):Promise<DiaryRow>{
  const actor=this.actor(ctx);validateReplay(input);
  const existing=await this.row(id);if(!existing)throw new MissionDiaryError('DIARY_NOT_FOUND');
  await this.authority.authorize(actor,existing.student_id,'CLOSE');
  const scope='learning.diary.close',prior=await replay<{id:string}>(this.db,scope,input);
  if(prior){const r=await this.row(prior.id);if(!r)throw new MissionDiaryError('DIARY_REPLAY_MISSING');return r;}
  if(existing.status!=='REGISTERED')throw new MissionDiaryError('DIARY_ALREADY_CLOSED');
  if(existing.version!==input.expectedVersion)throw new MissionDiaryError('DIARY_VERSION_CONFLICT');
  if(typeof input.missionCompleted!=='boolean')throw new MissionDiaryError('DIARY_OUTCOME_REQUIRED');
  if(input.interest!=null&&(!Number.isInteger(input.interest)||input.interest<1||input.interest>5))throw new MissionDiaryError('DIARY_INTEREST_INVALID');
  if(input.notes!=null&&(typeof input.notes!=='string'||input.notes.length>4000))throw new MissionDiaryError('DIARY_NOTES_INVALID');
  const at=this.clock().toISOString(),completed=input.missionCompleted?1:0;
  const update=this.db.prepare(`UPDATE learning_mission_diaries SET status='CLOSED',mission_completed=?,interest=?,notes=?,closed_at=?,closed_by_user_id=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status='REGISTERED'`).bind(completed,input.interest??null,input.notes??null,at,actor,at,id,existing.version);
  const audit=participationAudit(ctx,'learning.diary_closed','learning_diary',id,{missionCompleted:input.missionCompleted,previousVersion:existing.version},at);
  const guarded=this.db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN EXISTS(SELECT 1 FROM learning_mission_diaries WHERE id=? AND version=? AND status='CLOSED' AND closed_at=?) THEN ? ELSE json_extract('!', '$') END,?`).bind(audit.id,audit.occurredAt,audit.requestId,audit.actorType,audit.actorId,audit.action,audit.subjectType,audit.subjectId,audit.outcome,audit.environment,id,existing.version+1,at,JSON.stringify(audit.payload),audit.schemaVersion);
  try{await new D1AtomicWriter(this.db).commit([update,guarded,receipt(this.db,scope,input,id,{id},at)]);}catch(error){const old=await replay<{id:string}>(this.db,scope,input);if(old){const r=await this.row(old.id);if(r)return r;}if(String(error).includes('malformed JSON'))throw new MissionDiaryError('DIARY_VERSION_CONFLICT');throw error;}
  const r=await this.row(id);if(!r||r.status!=='CLOSED')throw new MissionDiaryError('DIARY_COMMIT_UNVERIFIED');return r;
 }
}
