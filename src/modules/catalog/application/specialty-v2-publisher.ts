/** PAP-1694 / PAP-1491 SPEC-UNLOCK — Founder-only, one-way V2 Specialty Publish.
 * Extend the existing Catalog writer/transaction boundary; never write V1 or Student grants.
 */
import type {RequestContext} from '../../../app/request-context';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {createCanonicalId,isCanonicalId} from '../../../platform/ids/canonical-id';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {SPECIALTY_V2_CANONICAL_PATH_CODES} from './specialty-v2-canonical-paths';
import {SpecialtyV2CatalogReader,type SpecialtyV2Detail} from './specialty-v2-catalog-reader';
import type {SpecialtyV2DraftProof} from './specialty-v2-draft-writer';

const scope='learning.specialty.v2.publish';
function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function conflict(message:string):never{
 throw new DomainError({code:ErrorCode.Conflict,message,category:'conflict',httpStatus:409});
}
function notFound():never{
 throw new DomainError({code:ErrorCode.NotFound,message:'SPECIALTY_V2_NOT_FOUND',category:'not_found',httpStatus:404});
}
export function normalizeSpecialtyV2Publish(raw:unknown):{type:'PUBLISH';expectedVersion:number}{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))invalid('SPECIALTY_V2_PUBLISH_BODY_INVALID');
 const v=raw as Record<string,unknown>;
 if(Object.keys(v).length!==2||!Object.hasOwn(v,'type')||!Object.hasOwn(v,'expectedVersion')||v.type!=='PUBLISH')
  invalid('SPECIALTY_V2_PUBLISH_FIELDS_INVALID');
 if(!Number.isSafeInteger(v.expectedVersion)||Number(v.expectedVersion)<1)
  invalid('SPECIALTY_V2_VERSION_INVALID');
 return {type:'PUBLISH',expectedVersion:Number(v.expectedVersion)};
}
function fold(name:string){return name.normalize('NFD').toLocaleLowerCase('vi').trim();}
type LinkedMission={level_id:string;mission_id:string;path_program_id:string|null;status:string|null;reconciliation_status:string|null;category:string|null};
export class SpecialtyV2Publisher{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async publish(context:RequestContext,actorUserId:string,id:string,raw:unknown,proof:SpecialtyV2DraftProof):Promise<SpecialtyV2Detail>{
  if(context.actor?.actorType!=='user'||context.actor.actorId!==actorUserId||!isCanonicalId(actorUserId))
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'SPECIALTY_V2_FOUNDER_REQUIRED',
    category:'forbidden',httpStatus:403});
  if(!isCanonicalId(id))invalid('SPECIALTY_V2_ID_INVALID');
  validateReplay(proof);
  const input=normalizeSpecialtyV2Publish(raw);
  const existingReceipt=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
  if(existingReceipt)return existingReceipt.dto;
  const reader=new SpecialtyV2CatalogReader(this.db),before=await reader.get(id);
  if(!before)notFound();
  if(before.status!=='DRAFT')conflict('SPECIALTY_V2_ALREADY_PUBLISHED');
  if(before.version!==input.expectedVersion)conflict('SPECIALTY_V2_VERSION_CONFLICT');
  if(before.name.trim().length<3||before.name.trim().length>160)invalid('SPECIALTY_V2_NAME_INVALID');
  const path=await this.db.prepare("SELECT code FROM path_programs WHERE id=? AND status='ACTIVE'")
   .bind(before.pathProgramId).first<{code:string}>();
  if(!path||!SPECIALTY_V2_CANONICAL_PATH_CODES.includes(path.code as typeof SPECIALTY_V2_CANONICAL_PATH_CODES[number]))
   invalid('SPECIALTY_V2_PATH_NOT_ACTIVE');
  const levels=[...before.levels].sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id));
  if(!levels.length||levels.length>12)invalid('SPECIALTY_V2_LEVELS_INVALID');
  const levelNames=new Set<string>(),missionIds=new Set<string>();
  for(const [index,level] of levels.entries()){
   const name=fold(level.name);
   if(!isCanonicalId(level.id)||level.order!==index+1||!name||levelNames.has(name))
    invalid('SPECIALTY_V2_LEVELS_INVALID');
   levelNames.add(name);
   for(const missionId of level.missionIds){
    if(!isCanonicalId(missionId)||missionIds.has(missionId))invalid('SPECIALTY_V2_DUPLICATE_MISSION');
    missionIds.add(missionId);
   }
  }
  if(missionIds.size===0)invalid('SPECIALTY_V2_MISSION_REQUIRED');
  if(missionIds.size!==before.missionCountDistinct)conflict('SPECIALTY_V2_MISSION_COUNT_CONFLICT');
  const linkRows=await this.db.prepare(
   'SELECT l.level_id,l.mission_id,m.path_program_id,m.status,m.reconciliation_status,m.category '+
   'FROM learning_specialty_v2_mission_links l LEFT JOIN learning_missions m ON m.id=l.mission_id '+
   'WHERE l.specialty_id=? ORDER BY l.level_id,l.mission_id'
  ).bind(id).all<LinkedMission>();
  if(linkRows.results.length!==missionIds.size)conflict('SPECIALTY_V2_MISSION_COUNT_CONFLICT');
  let validMissionCount=0;
  for(const link of linkRows.results){
   if(!missionIds.has(link.mission_id)||link.path_program_id!==before.pathProgramId||(link.category!==null&&link.category!=='PINO Afterschool'))
    invalid('SPECIALTY_V2_MISSION_PATH_OR_STATE');
   if(link.status==='ACTIVE'&&link.reconciliation_status==='READY')validMissionCount++;
  }
  if(validMissionCount===0)invalid('SPECIALTY_V2_MISSION_REQUIRED');
  if(new Set(before.prerequisiteIds).size!==before.prerequisiteIds.length)
   invalid('SPECIALTY_V2_PREREQUISITES_INVALID');
  for(const prerequisiteId of before.prerequisiteIds){
   if(!isCanonicalId(prerequisiteId)||prerequisiteId===id)invalid('SPECIALTY_V2_PREREQUISITES_INVALID');
   const prerequisite=await reader.get(prerequisiteId);
   if(!prerequisite||prerequisite.pathProgramId!==before.pathProgramId)
    invalid('SPECIALTY_V2_PREREQUISITE_NOT_FOUND_OR_PATH_MISMATCH');
  }
  const cycle=await this.db.prepare(
   'WITH RECURSIVE chain(id) AS ('+
   'SELECT prerequisite_specialty_id FROM learning_specialty_v2_prerequisites WHERE specialty_id=? '+
   'UNION SELECT l.prerequisite_specialty_id FROM learning_specialty_v2_prerequisites l JOIN chain ON l.specialty_id=chain.id'+
   ') SELECT id FROM chain WHERE id=? LIMIT 1'
  ).bind(id,id).first<{id:string}>();
  if(cycle)invalid('SPECIALTY_V2_PREREQUISITE_CYCLE');
  const at=this.clock().toISOString(),version=input.expectedVersion+1;
  const after:SpecialtyV2Detail={...before,status:'ACTIVE',version,updatedAt:at};
  const delta={before,after,source:'HO_FOUNDER_PUBLISH_BUTTON'};
  // Commit-time predicates also fence concurrent changes to canonical Path, Mission and prerequisite state.
  // The immediately following audit-event sentinel raises on a failed CAS so no partial replay/audit survives.
  const guard=" AND EXISTS(SELECT 1 FROM path_programs p WHERE p.id=path_program_id AND p.status='ACTIVE' AND p.code IN (?,?,?,?))"+
   " AND EXISTS(SELECT 1 FROM learning_specialty_v2_levels l WHERE l.specialty_id=learning_specialties_v2.id)"+
   " AND EXISTS(SELECT 1 FROM learning_specialty_v2_mission_links k JOIN learning_missions m ON m.id=k.mission_id WHERE k.specialty_id=learning_specialties_v2.id AND m.path_program_id=learning_specialties_v2.path_program_id AND m.status='ACTIVE' AND m.reconciliation_status='READY' AND (m.category IS NULL OR m.category='PINO Afterschool'))"+
    " AND NOT EXISTS(SELECT 1 FROM learning_specialty_v2_mission_links k JOIN learning_missions m ON m.id=k.mission_id WHERE k.specialty_id=learning_specialties_v2.id AND m.category IS NOT NULL AND m.category<>'PINO Afterschool')"+
   " AND NOT EXISTS(SELECT 1 FROM learning_specialty_v2_prerequisites k LEFT JOIN learning_specialties_v2 p ON p.id=k.prerequisite_specialty_id WHERE k.specialty_id=learning_specialties_v2.id AND (p.id IS NULL OR p.path_program_id<>learning_specialties_v2.path_program_id))";
  const statements:D1PreparedStatement[]=[
   this.db.prepare("UPDATE learning_specialties_v2 SET status='ACTIVE',version=version+1,updated_at=?,updated_by_user_id=? WHERE id=? AND status='DRAFT' AND version=?"+guard)
    .bind(at,actorUserId,id,input.expectedVersion,...SPECIALTY_V2_CANONICAL_PATH_CODES),
   this.db.prepare("INSERT INTO learning_specialty_v2_events(id,specialty_id,action,actor_user_id,resulting_version,payload_json,occurred_at) SELECT ?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(SELECT 1 FROM learning_specialties_v2 WHERE id=? AND version=? AND updated_at=? AND status='ACTIVE') THEN ? ELSE json_extract('!','$') END,?")
    .bind(createCanonicalId<'specialty_event'>(),id,'PUBLISHED',actorUserId,version,id,version,at,JSON.stringify(delta),at),
   new AuditRepository(this.db).prepareAppend(
    participationAudit(context,'learning.specialty_v2_published','learning_specialty_v2',id,delta,at)),
   receipt(this.db,scope,proof,id,{dto:after},at),
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){
   const again=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
   if(again)return again.dto;
   if(/malformed JSON|UNIQUE constraint|FOREIGN KEY|CHECK constraint|SPECIALTY_V2_|constraint failed|SQLITE_CONSTRAINT/i.test(String(error)))
    conflict('SPECIALTY_V2_PUBLISH_CONFLICT');
   throw error;
  }
  const verified=await reader.get(id);
  if(!verified||verified.version!==version||verified.status!=='ACTIVE'||
     verified.missionCountDistinct!==before.missionCountDistinct||
     JSON.stringify(verified.levels)!==JSON.stringify(before.levels)||
     JSON.stringify(verified.prerequisiteIds)!==JSON.stringify(before.prerequisiteIds))
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:'SPECIALTY_V2_PUBLISH_READBACK_FAILED',
    category:'infrastructure',httpStatus:503});
  return verified;
 }
}
