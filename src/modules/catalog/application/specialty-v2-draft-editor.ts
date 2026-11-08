/** PAP-1493 / PAP-1491 SPEC-UNLOCK: DRAFT-only metadata editor.
 * No path reassignment, publishing, mission link, prerequisite, or grant mutation.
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
import {requireAvailableSpecialtyV2Name,specialtyV2SnapshotGuard} from './specialty-v2-name-guard';

const scope='learning.specialty.v2.update_draft';
function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function conflict(message:string):never{
 throw new DomainError({code:ErrorCode.Conflict,message,category:'conflict',httpStatus:409});
}
function notFound():never{
 throw new DomainError({code:ErrorCode.NotFound,message:'SPECIALTY_V2_NOT_FOUND',category:'not_found',httpStatus:404});
}
function normalizeUpdate(raw:unknown){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))invalid('SPECIALTY_V2_DRAFT_BODY_INVALID');
 const data=raw as Record<string,unknown>;
 if(Object.keys(data).some(k=>!['expectedVersion','name','description','tags'].includes(k)))
  invalid('SPECIALTY_V2_DRAFT_FIELD_NOT_ALLOWED');
 if(!Number.isSafeInteger(data.expectedVersion)||Number(data.expectedVersion)<1)
  invalid('SPECIALTY_V2_VERSION_INVALID');
 if(!['name','description','tags'].some(k=>Object.hasOwn(data,k)))
  invalid('SPECIALTY_V2_DRAFT_UPDATE_EMPTY');
 if(data.name!==undefined&&(typeof data.name!=='string'||data.name.trim().length<3||data.name.trim().length>160))
  invalid('SPECIALTY_V2_NAME_INVALID');
 if(data.description!==undefined&&data.description!==null&&
    (typeof data.description!=='string'||data.description.length>4000))
  invalid('SPECIALTY_V2_DESCRIPTION_INVALID');
 if(data.tags!==undefined){
  if(!Array.isArray(data.tags)||data.tags.length>20||
     !data.tags.every(t=>typeof t==='string'&&t===t.trim()&&t.length>=1&&t.length<=48))
   invalid('SPECIALTY_V2_TAGS_INVALID');
  const folded=new Set((data.tags as string[]).map(t=>t.normalize('NFD').toLocaleLowerCase('vi')));
  if(folded.size!==data.tags.length)invalid('SPECIALTY_V2_TAG_DUPLICATE');
 }
 return {expectedVersion:Number(data.expectedVersion),name:data.name,
  description:data.description,tags:data.tags as string[]|undefined};
}
export class SpecialtyV2DraftEditor{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async updateDraft(context:RequestContext,actorUserId:string,id:string,raw:unknown,proof:SpecialtyV2DraftProof):Promise<SpecialtyV2Detail>{
  if(context.actor?.actorType!=='user'||context.actor.actorId!==actorUserId||!isCanonicalId(actorUserId))
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,
    message:'SPECIALTY_V2_FOUNDER_REQUIRED',category:'forbidden',httpStatus:403});
  if(!isCanonicalId(id))invalid('SPECIALTY_V2_ID_INVALID');
  validateReplay(proof);
  const input=normalizeUpdate(raw);
  const prior=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
  if(prior)return prior.dto;
  const reader=new SpecialtyV2CatalogReader(this.db);
  const existing=await reader.get(id);
  if(!existing)notFound();
  if(existing.status!=='DRAFT')conflict('SPECIALTY_V2_PUBLISHED_METADATA_LOCKED');
  if(existing.version!==input.expectedVersion)conflict('SPECIALTY_V2_VERSION_CONFLICT');
  const nameSnapshot=await requireAvailableSpecialtyV2Name(this.db,existing.pathProgramId,id,input.name??existing.name);
  const at=this.clock().toISOString(),nextVersion=existing.version+1;
  const dto:SpecialtyV2Detail={...existing,name:input.name?.trim()??existing.name,
   description:input.description===undefined?existing.description:input.description===null?null:input.description.trim(),
   tags:input.tags??existing.tags,version:nextVersion,updatedAt:at};
  const change='DRAFT_METADATA_UPDATED';
  const statements=[
   this.db.prepare("UPDATE learning_specialties_v2 SET name=?,description=?,tags_json=?,version=version+1,updated_at=?,updated_by_user_id=? WHERE id=? AND status='DRAFT' AND version=?"+specialtyV2SnapshotGuard())
    .bind(dto.name,dto.description,JSON.stringify(dto.tags),at,actorUserId,id,input.expectedVersion,
     existing.pathProgramId,nameSnapshot.rowCount,existing.pathProgramId,nameSnapshot.totalVersion),
   this.db.prepare("INSERT INTO learning_specialty_v2_events(id,specialty_id,action,actor_user_id,resulting_version,payload_json,occurred_at) SELECT ?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(SELECT 1 FROM learning_specialties_v2 WHERE id=? AND version=? AND updated_at=? AND status='DRAFT') THEN ? ELSE json_extract('!','$') END,?")
    .bind(createCanonicalId<'specialty_event'>(),id,change,actorUserId,nextVersion,id,nextVersion,at,JSON.stringify({before:existing,after:dto}),at),
   new AuditRepository(this.db).prepareAppend(
    participationAudit(context,'learning.specialty_v2_draft_updated','learning_specialty_v2',id,{before:existing,after:dto},at)),
   receipt(this.db,scope,proof,id,{dto},at),
  ];
  try{
   await new D1AtomicWriter(this.db).commit(statements);
  }catch(error){
   const again=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
   if(again)return again.dto;
   const message=String(error);
   if(message.includes('malformed JSON')||message.includes('UNIQUE constraint')||
      message.includes('SPECIALTY_V2_PUBLISHED'))
    conflict('SPECIALTY_V2_VERSION_CONFLICT');
   throw error;
  }
  const verified=await reader.get(id);
  if(!verified||verified.version!==nextVersion||verified.status!=='DRAFT')
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:'SPECIALTY_V2_UPDATE_READBACK_MISSING',category:'infrastructure',httpStatus:503});
  return verified;
 }
}
