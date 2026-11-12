/** PAP-1731 / PAP-1491 SPEC-UNLOCK — Founder-only zero-prep ACTIVE -> DRAFT.
 * Core authoritative Catalog transaction. Existing immutable PUBLISHED graph is NEVER changed.
 * Do not mutate/revoke Student grants, mission results or historical dependent prerequisites.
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

const scope='learning.specialty.v2.unpublish';
function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function conflict(message:string):never{
 throw new DomainError({code:ErrorCode.Conflict,message,category:'conflict',httpStatus:409});
}
export function normalizeSpecialtyV2Unpublish(raw:unknown):{type:'UNPUBLISH';expectedVersion:number}{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))invalid('SPECIALTY_V2_UNPUBLISH_BODY_INVALID');
 const x=raw as Record<string,unknown>;
 if(Object.keys(x).length!==2||!Object.hasOwn(x,'type')||!Object.hasOwn(x,'expectedVersion')||x.type!=='UNPUBLISH')
  invalid('SPECIALTY_V2_UNPUBLISH_FIELDS_INVALID');
 if(!Number.isSafeInteger(x.expectedVersion)||Number(x.expectedVersion)<1)
  invalid('SPECIALTY_V2_VERSION_INVALID');
 return {type:'UNPUBLISH',expectedVersion:Number(x.expectedVersion)};
}
export class SpecialtyV2Unpublisher{
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async unpublish(context:RequestContext,actorUserId:string,id:string,raw:unknown,proof:SpecialtyV2DraftProof):Promise<SpecialtyV2Detail>{
  if(context.actor?.actorType!=='user'||context.actor.actorId!==actorUserId||!isCanonicalId(actorUserId))
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'SPECIALTY_V2_FOUNDER_REQUIRED',
    category:'forbidden',httpStatus:403});
  if(!isCanonicalId(id))invalid('SPECIALTY_V2_ID_INVALID');
  validateReplay(proof);
  const command=normalizeSpecialtyV2Unpublish(raw);
  const prior=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
  if(prior)return prior.dto;
  const reader=new SpecialtyV2CatalogReader(this.db);
  const before=await reader.get(id);
  if(!before)
   throw new DomainError({code:ErrorCode.NotFound,message:'SPECIALTY_V2_NOT_FOUND',
    category:'not_found',httpStatus:404});
  if(before.status!=='ACTIVE')conflict('SPECIALTY_V2_UNPUBLISH_REQUIRES_ACTIVE');
  if(before.version!==command.expectedVersion)conflict('SPECIALTY_V2_VERSION_CONFLICT');
  const at=this.clock().toISOString(),version=command.expectedVersion+1;
  const after:SpecialtyV2Detail={...before,status:'DRAFT',version,updatedAt:at};
  // before is a complete immutable historical graph in this append-only event.
  // The original PUBLISHED event is also immutable and survives later DRAFT edits.
  const delta={before,after,source:'HO_FOUNDER_INLINE_STATUS',previousPublishedVersion:before.version};
  const statements:D1PreparedStatement[]=[
   this.db.prepare("UPDATE learning_specialties_v2 SET status='DRAFT',version=version+1,updated_at=?,updated_by_user_id=? WHERE id=? AND status='ACTIVE' AND version=?")
    .bind(at,actorUserId,id,command.expectedVersion),
   this.db.prepare("INSERT INTO learning_specialty_v2_events(id,specialty_id,action,actor_user_id,resulting_version,payload_json,occurred_at) SELECT ?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(SELECT 1 FROM learning_specialties_v2 WHERE id=? AND version=? AND status='DRAFT' AND updated_at=?) THEN ? ELSE json_extract('!','$') END,?")
    .bind(createCanonicalId<'specialty_event'>(),id,'UNPUBLISHED',actorUserId,version,id,version,at,JSON.stringify(delta),at),
   new AuditRepository(this.db).prepareAppend(
    participationAudit(context,'learning.specialty_v2_unpublished','learning_specialty_v2',id,delta,at)),
   receipt(this.db,scope,proof,id,{dto:after},at),
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){
   const again=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
   if(again)return again.dto;
   if(/malformed JSON|UNIQUE constraint|FOREIGN KEY|CHECK constraint|SPECIALTY_V2_|constraint failed|SQLITE_CONSTRAINT/i.test(String(error)))
    conflict('SPECIALTY_V2_UNPUBLISH_CONFLICT');
   throw error;
  }
  const verified=await reader.get(id);
  if(!verified||verified.status!=='DRAFT'||verified.version!==version||
     verified.missionCountDistinct!==before.missionCountDistinct||
     JSON.stringify(verified.levels)!==JSON.stringify(before.levels)||
     JSON.stringify(verified.prerequisiteIds)!==JSON.stringify(before.prerequisiteIds))
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:'SPECIALTY_V2_UNPUBLISH_READBACK_FAILED',
    category:'infrastructure',httpStatus:503});
  return verified;
 }
}
