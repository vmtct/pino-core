/** PAP-2524 — Source-only mapping persistence candidate. No migration or transport admission. */
import type {RequestContext} from '../../../app/request-context';
import type {AccessPrincipal} from '../../access-control/domain/types';
import {parseCanonicalId} from '../../../platform/ids/canonical-id';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {parseNotionReference} from './notion-private-reader';
import type {Mapping} from './mission-lesson-service';

const namespace='learning.mission.lesson_mapping';
const denied=():never=>{throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'LESSON_MAPPING_FORBIDDEN',category:'forbidden',httpStatus:403});};
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:'LESSON_MAPPING_INVALID',category:'validation',httpStatus:400});};
const conflict=():never=>{throw new DomainError({code:ErrorCode.Conflict,message:'LESSON_MAPPING_VERSION_CONFLICT',category:'conflict',httpStatus:409});};
type Row={mission_id:string;notion_page_id:string|null;version:number;updated_at:string};
type Receipt={missionId:string;version:number;auditId:string};
type Update={reference:string|null;expectedVersion:number;idempotencyKeyHash:string;requestFingerprint:string};
export interface MissionLessonMappingDependencies{
 db:D1Database;allowedRoots:readonly string[];
 authorizeMappingEdit:(ctx:RequestContext,principal:AccessPrincipal,centerId:string,missionId:string)=>Promise<void>;
 clock?:()=>Date;
}
export class MissionLessonMappingRepository{
 private readonly roots:Set<string>;
 constructor(private readonly deps:MissionLessonMappingDependencies){
  this.roots=new Set(deps.allowedRoots);
  if(!this.roots.size||[...this.roots].some(x=>parseNotionReference(x)!==x))invalid();
 }
 private async raw(missionId:string){return this.deps.db.prepare('SELECT s.mission_id,s.notion_page_id,s.version,s.updated_at FROM learning_mission_lesson_sources s JOIN learning_missions m ON m.id=s.mission_id WHERE s.mission_id=?').bind(missionId).first<Row>();}
 /** Server-only lookup reached AFTER native TOS Assignment authority. */
 async getEditorialMapping(missionId:string):Promise<Mapping|null>{
  parseCanonicalId<'learning_mission'>(missionId);
  const row=await this.raw(missionId);
  if(!row?.notion_page_id||!this.roots.has(row.notion_page_id))return null;
  return {missionId:row.mission_id,reference:row.notion_page_id,revision:String(row.version),admitted:true};
 }
 private async requireEditor(ctx:RequestContext,p:AccessPrincipal,centerId:string,missionId:string){
  if(ctx.environment==='production'||ctx.actor?.actorType!=='user'||ctx.actor.actorId!==p.userId||ctx.actor.support||!p.staffMemberId)denied();
  try{parseCanonicalId<'center'>(centerId);parseCanonicalId<'learning_mission'>(missionId);parseCanonicalId(p.userId);}catch{return invalid();}
  // Must be wired to actual BO surface and a feature-specific Center/record ACL, never generic catalog manage.
  await this.deps.authorizeMappingEdit(ctx,p,centerId,missionId);
 }
 async readForEditor(ctx:RequestContext,p:AccessPrincipal,centerId:string,missionId:string){
  await this.requireEditor(ctx,p,centerId,missionId);
  const mission=await this.deps.db.prepare('SELECT id FROM learning_missions WHERE id=?').bind(missionId).first<{id:string}>();
  if(!mission) return null;
  const row=await this.raw(missionId);
  return {missionId,reference:row?.notion_page_id??null,version:row?.version??0};
 }
 async update(ctx:RequestContext,p:AccessPrincipal,centerId:string,missionId:string,input:Update){
  await this.requireEditor(ctx,p,centerId,missionId);
  if(!input||Object.keys(input).some(k=>!['reference','expectedVersion','idempotencyKeyHash','requestFingerprint'].includes(k))||!Object.hasOwn(input,'reference')||
   !Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<0)return invalid();
  validateReplay(input);
  const normalized=input.reference===null?null:parseNotionReference(input.reference);
  if(input.reference!==null&&(!normalized||!this.roots.has(normalized)))return invalid();
  const db=this.deps.db;
  // command_receipts.command_scope is limited to 64 characters. Preserve the full
  // namespace/actor/Center/Mission isolation without widening canonical storage.
  const scopeBytes=new TextEncoder().encode(JSON.stringify([namespace,p.userId,centerId,missionId]));
  const scopeDigest=await crypto.subtle.digest('SHA-256',scopeBytes);
  const scope=Array.from(new Uint8Array(scopeDigest),byte=>byte.toString(16).padStart(2,'0')).join('');
  const prior=await replay<Receipt>(db,scope,input);
  const verify=async(result:Receipt)=>{
   if(result.missionId!==missionId||result.version!==input.expectedVersion+1)return conflict();
   const audit=await db.prepare('SELECT id FROM audit_events WHERE id=? AND subject_id=? AND action=? AND actor_id=?').bind(result.auditId,missionId,'learning.mission_lesson_mapping_updated',p.userId).first<{id:string}>();
   if(!audit)throw new Error('LESSON_MAPPING_COMMIT_UNVERIFIED');
   return {missionId,reference:normalized,version:result.version,auditVerified:true};
  };
  if(prior)return verify(prior);
  const existing=await this.raw(missionId);
  if((existing?.version??0)!==input.expectedVersion)return conflict();
  const next=input.expectedVersion+1,at=(this.deps.clock??(()=>new Date()))().toISOString();
  const id=parseCanonicalId<'learning_mission'>(missionId);
  const event=participationAudit(ctx,'learning.mission_lesson_mapping_updated','learning_mission',id,
   {centerId,previousVersion:input.expectedVersion,version:next,linked:normalized!==null},at);
  const change=input.expectedVersion===0?
   db.prepare('INSERT INTO learning_mission_lesson_sources(mission_id,notion_page_id,version,updated_at,updated_by_user_id) SELECT ?,?,1,?,? WHERE EXISTS(SELECT 1 FROM learning_missions WHERE id=?) AND NOT EXISTS(SELECT 1 FROM learning_mission_lesson_sources WHERE mission_id=?)').bind(id,normalized,at,p.userId,id,id):
   db.prepare('UPDATE learning_mission_lesson_sources SET notion_page_id=?,version=?,updated_at=?,updated_by_user_id=? WHERE mission_id=? AND version=?').bind(normalized,next,at,p.userId,id,input.expectedVersion);
  const audit=db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version)
   SELECT ?,?,?,?,?,?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(SELECT 1 FROM learning_mission_lesson_sources WHERE mission_id=? AND version=? AND updated_at=? AND notion_page_id IS ?) THEN ? ELSE json_extract('!', '$') END,?`).bind(
    event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,id,next,at,normalized,JSON.stringify(event.payload),event.schemaVersion);
  const result={missionId,version:next,auditId:event.id};
  await this.requireEditor(ctx,p,centerId,missionId);
  try{await new D1AtomicWriter(db).commit([change,audit,receipt(db,scope,input,id,result,at)]);}
  catch(e){const previous=await replay<Receipt>(db,scope,input);if(previous)return verify(previous);if(/malformed JSON|UNIQUE constraint/i.test(String(e)))return conflict();throw e;}
  const row=await this.raw(missionId);
  if(row?.version!==next||row.notion_page_id!==normalized||row.updated_at!==at)throw new Error('LESSON_MAPPING_COMMIT_UNVERIFIED');
  return verify(result);
 }
}
