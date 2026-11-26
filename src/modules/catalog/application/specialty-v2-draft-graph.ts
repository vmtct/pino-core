/** PAP-1493 / PAP-1491 SPEC-UNLOCK — S5 DRAFT-only structured editor.
 * No publication, historical membership rewrite, StudentResult or commercial V1 access.
 * One versioned, audited, idempotent command; SQLite constraints remain final authority.
 */
import type {RequestContext} from '../../../app/request-context';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {createCanonicalId,isCanonicalId} from '../../../platform/ids/canonical-id';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {SpecialtyV2CatalogReader,type SpecialtyV2Detail} from './specialty-v2-catalog-reader';
import type {SpecialtyV2DraftProof} from './specialty-v2-draft-writer';

const scope='learning.specialty.v2.draft_graph';
const maxLevels=12,maxPrerequisites=20,maxTags=20;
type SetOverview={type:'SET_OVERVIEW';expectedVersion:number;levelCount:number;prerequisiteIds:string[];tags:string[]};
type MissionAction={type:'LINK_MISSION'|'UNLINK_MISSION';expectedVersion:number;levelId:string;missionId:string};
type Command=SetOverview|MissionAction;
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:'conflict',httpStatus:409});}
function missing():never{throw new DomainError({code:ErrorCode.NotFound,message:'SPECIALTY_V2_NOT_FOUND',category:'not_found',httpStatus:404});}
function assertKeys(record:Record<string,unknown>,keys:readonly string[]):void{
 if(Object.keys(record).some(k=>!keys.includes(k))||keys.some(k=>!Object.hasOwn(record,k)))invalid('SPECIALTY_V2_GRAPH_FIELDS_INVALID');
}
export function normalizeSpecialtyV2DraftCommand(raw:unknown):Command{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))invalid('SPECIALTY_V2_GRAPH_BODY_INVALID');
 const v=raw as Record<string,unknown>;
 if(!Number.isSafeInteger(v.expectedVersion)||Number(v.expectedVersion)<1)invalid('SPECIALTY_V2_VERSION_INVALID');
 if(v.type==='SET_OVERVIEW'){
  assertKeys(v,['type','expectedVersion','levelCount','prerequisiteIds','tags']);
  if(!Number.isSafeInteger(v.levelCount)||Number(v.levelCount)<1||Number(v.levelCount)>maxLevels)
   invalid('SPECIALTY_V2_LEVEL_COUNT_INVALID');
  if(!Array.isArray(v.prerequisiteIds)||v.prerequisiteIds.length>maxPrerequisites||
     !v.prerequisiteIds.every(x=>typeof x==='string'&&isCanonicalId(x))||
     new Set(v.prerequisiteIds).size!==v.prerequisiteIds.length)invalid('SPECIALTY_V2_PREREQUISITES_INVALID');
  if(!Array.isArray(v.tags)||v.tags.length>maxTags||
     !v.tags.every(x=>typeof x==='string'&&x===x.trim()&&x.length>=1&&x.length<=48))
   invalid('SPECIALTY_V2_TAGS_INVALID');
  const folded=new Set((v.tags as string[]).map(t=>t.normalize('NFD').toLocaleLowerCase('vi')));
  if(folded.size!==v.tags.length)invalid('SPECIALTY_V2_TAG_DUPLICATE');
  return {type:'SET_OVERVIEW',expectedVersion:Number(v.expectedVersion),levelCount:Number(v.levelCount),
    prerequisiteIds:v.prerequisiteIds,tags:v.tags as string[]};
 }
 if(v.type==='LINK_MISSION'||v.type==='UNLINK_MISSION'){
  assertKeys(v,['type','expectedVersion','levelId','missionId']);
  if(typeof v.levelId!=='string'||!isCanonicalId(v.levelId)||
     typeof v.missionId!=='string'||!isCanonicalId(v.missionId))invalid('SPECIALTY_V2_MISSION_REF_INVALID');
  return {type:v.type,expectedVersion:Number(v.expectedVersion),levelId:v.levelId,missionId:v.missionId};
 }
 invalid('SPECIALTY_V2_GRAPH_ACTION_INVALID');
}
function orderedLevels(detail:SpecialtyV2Detail){
 const result=[...detail.levels].sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id));
 if(result.some((l,i)=>l.order!==i+1))conflict('SPECIALTY_V2_LEVEL_ORDER_CORRUPT');
 return result;
}
export class SpecialtyV2DraftGraph{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async execute(context:RequestContext,actorUserId:string,id:string,raw:unknown,proof:SpecialtyV2DraftProof):Promise<SpecialtyV2Detail>{
  if(context.actor?.actorType!=='user'||context.actor.actorId!==actorUserId||!isCanonicalId(actorUserId))
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,
     message:'SPECIALTY_V2_FOUNDER_REQUIRED',category:'forbidden',httpStatus:403});
  if(!isCanonicalId(id))invalid('SPECIALTY_V2_ID_INVALID');
  validateReplay(proof);
  const input=normalizeSpecialtyV2DraftCommand(raw);
  const previous=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
  if(previous)return previous.dto;
  const reader=new SpecialtyV2CatalogReader(this.db),existing=await reader.get(id);
  if(!existing)missing();
  if(existing.status!=='DRAFT')conflict('SPECIALTY_V2_PUBLISHED_MEMBERSHIP_POLICY_PENDING');
  if(existing.version!==input.expectedVersion)conflict('SPECIALTY_V2_VERSION_CONFLICT');
  const at=this.clock().toISOString(),nextVersion=existing.version+1;
  const levels=orderedLevels(existing);
  const planned:SpecialtyV2Detail={...existing,version:nextVersion,updatedAt:at,
    tags:[...existing.tags],prerequisiteIds:[...existing.prerequisiteIds],
    levels:levels.map(l=>({...l,missionIds:[...l.missionIds]}))};
  const extra:D1PreparedStatement[]=[];
  if(input.type==='SET_OVERVIEW'){
   if(input.levelCount<levels.length&&levels.slice(input.levelCount).some(l=>l.missionIds.length))
    conflict('SPECIALTY_V2_NONEMPTY_LEVEL_DELETE_NOT_ALLOWED');
   for(const prerequisiteId of input.prerequisiteIds){
    if(prerequisiteId===id)conflict('SPECIALTY_V2_PREREQUISITE_CYCLE');
    const referenced=await reader.get(prerequisiteId);
    if(!referenced||referenced.pathProgramId!==existing.pathProgramId)
     conflict('SPECIALTY_V2_PREREQUISITE_PATH_MISMATCH');
   }
   for(const removed of levels.slice(input.levelCount).reverse())
    extra.push(this.db.prepare('DELETE FROM learning_specialty_v2_levels WHERE id=? AND specialty_id=?')
      .bind(removed.id,id));
   planned.levels=planned.levels.slice(0,input.levelCount);
   for(let order=levels.length+1;order<=input.levelCount;order++){
    const level={id:createCanonicalId<'specialty_level'>(),order,name:'Level '+order,missionIds:[]};
    extra.push(this.db.prepare('INSERT INTO learning_specialty_v2_levels(id,specialty_id,sort_order,name,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .bind(level.id,id,level.order,level.name,at,at));
    planned.levels.push(level);
   }
   for(const removed of existing.prerequisiteIds.filter(x=>!input.prerequisiteIds.includes(x)))
    extra.push(this.db.prepare('DELETE FROM learning_specialty_v2_prerequisites WHERE specialty_id=? AND prerequisite_specialty_id=?').bind(id,removed));
   for(const added of input.prerequisiteIds.filter(x=>!existing.prerequisiteIds.includes(x)))
    extra.push(this.db.prepare('INSERT INTO learning_specialty_v2_prerequisites(specialty_id,prerequisite_specialty_id,created_at,created_by_user_id) VALUES(?,?,?,?)').bind(id,added,at,actorUserId));
   planned.prerequisiteIds=[...input.prerequisiteIds].sort();
   planned.tags=[...input.tags];
  }else{
   const level=planned.levels.find(l=>l.id===input.levelId);
   if(!level)conflict('SPECIALTY_V2_LEVEL_NOT_FOUND');
   const current=planned.levels.flatMap(l=>l.missionIds);
   const exists=current.includes(input.missionId);
   if(input.type==='LINK_MISSION'){
    if(exists)conflict('SPECIALTY_V2_DUPLICATE_MISSION');
    const mission=await this.db.prepare('SELECT id,path_program_id,status,reconciliation_status,category FROM learning_missions WHERE id=?')
      .bind(input.missionId).first<{id:string;path_program_id:string;status:string;reconciliation_status:string;category:string|null}>();
    if(!mission||mission.path_program_id!==existing.pathProgramId||mission.status!=='ACTIVE'||mission.reconciliation_status!=='READY'||(mission.category!==null&&mission.category!=='PINO Afterschool'))
     conflict('SPECIALTY_V2_MISSION_PATH_OR_STATE');
    extra.push(this.db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM learning_missions WHERE id=? AND path_program_id=? AND status='ACTIVE' AND reconciliation_status='READY' AND (category IS NULL OR category='PINO Afterschool')) THEN 1 ELSE json_extract('!','$') END").bind(input.missionId,existing.pathProgramId));
    extra.push(this.db.prepare('INSERT INTO learning_specialty_v2_mission_links(specialty_id,level_id,mission_id,created_at,created_by_user_id) VALUES(?,?,?,?,?)')
      .bind(id,input.levelId,input.missionId,at,actorUserId));
    level.missionIds.push(input.missionId);level.missionIds.sort();
    planned.missionCountDistinct++;
   }else{
    if(!level.missionIds.includes(input.missionId))conflict('SPECIALTY_V2_LINK_NOT_FOUND');
    extra.push(this.db.prepare('DELETE FROM learning_specialty_v2_mission_links WHERE specialty_id=? AND level_id=? AND mission_id=?')
      .bind(id,input.levelId,input.missionId));
    level.missionIds=level.missionIds.filter(x=>x!==input.missionId);
    planned.missionCountDistinct--;
   }
  }
  const eventPayload={action:input.type,before:existing,after:planned};
  const statements:D1PreparedStatement[]=[
   this.db.prepare("UPDATE learning_specialties_v2 SET tags_json=?,version=version+1,updated_at=?,updated_by_user_id=? WHERE id=? AND status='DRAFT' AND version=?")
    .bind(JSON.stringify(planned.tags),at,actorUserId,id,input.expectedVersion),
   // Sentinel must immediately follow CAS update; failed CAS aborts entire D1 batch atomically.
   this.db.prepare("INSERT INTO learning_specialty_v2_events(id,specialty_id,action,actor_user_id,resulting_version,payload_json,occurred_at) SELECT ?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(SELECT 1 FROM learning_specialties_v2 WHERE id=? AND version=? AND updated_at=? AND status='DRAFT') THEN ? ELSE json_extract('!','$') END,?")
    .bind(createCanonicalId<'specialty_event'>(),id,input.type,actorUserId,nextVersion,id,nextVersion,at,JSON.stringify(eventPayload),at),
   ...extra,
   new AuditRepository(this.db).prepareAppend(participationAudit(context,
     'learning.specialty_v2_draft_graph_updated','learning_specialty_v2',id,eventPayload,at)),
   receipt(this.db,scope,proof,id,{dto:planned},at),
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){
   const again=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
   if(again)return again.dto;
   const message=String(error);
   if(/malformed JSON|UNIQUE constraint|FOREIGN KEY|CHECK constraint|SPECIALTY_V2_|constraint failed|SQLITE_CONSTRAINT/i.test(message))
    conflict('SPECIALTY_V2_GRAPH_CONFLICT');
   throw error;
  }
  const readback=await reader.get(id);
  if(!readback||readback.version!==nextVersion||readback.status!=='DRAFT'||
     readback.missionCountDistinct!==planned.missionCountDistinct||
     readback.levels.length!==planned.levels.length||
     readback.prerequisiteIds.join('|')!==planned.prerequisiteIds.join('|'))
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:'SPECIALTY_V2_GRAPH_READBACK_FAILED',category:'infrastructure',httpStatus:503});
  return readback;
 }
}
