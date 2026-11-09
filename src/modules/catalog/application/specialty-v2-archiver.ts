/** PAP-1731 / PAP-1491 SPEC-UNLOCK S1L-A — Founder-only safe Archive / Restore.
 * Staging V2 Grant writer/reader (PAP-1518) is NOT live. Archive must not
 * assume that a published specialty has zero historic effective grants:
 * fail closed unless the catalog proves it has NEVER been published.
 * S1L-U UNPUBLISH is deliberately separate and never uses these guards.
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

type Action='ARCHIVE'|'RESTORE';
const scopeFor=(action:Action)=>action==='ARCHIVE'?'learning.specialty.v2.archive':'learning.specialty.v2.restore';
function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function conflict(message:string):never{
 throw new DomainError({code:ErrorCode.Conflict,message,category:'conflict',httpStatus:409});
}
export function normalizeSpecialtyV2Lifecycle(raw:unknown):{type:Action;expectedVersion:number}{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))invalid('SPECIALTY_V2_LIFECYCLE_BODY_INVALID');
 const x=raw as Record<string,unknown>;
 if(Object.keys(x).length!==2||!Object.hasOwn(x,'type')||!Object.hasOwn(x,'expectedVersion')||
   (x.type!=='ARCHIVE'&&x.type!=='RESTORE'))invalid('SPECIALTY_V2_LIFECYCLE_FIELDS_INVALID');
 if(!Number.isSafeInteger(x.expectedVersion)||Number(x.expectedVersion)<1)
  invalid('SPECIALTY_V2_VERSION_INVALID');
 return {type:x.type,expectedVersion:Number(x.expectedVersion)};
}
export class SpecialtyV2Archiver {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async transition(context:RequestContext,actorUserId:string,id:string,raw:unknown,proof:SpecialtyV2DraftProof):Promise<SpecialtyV2Detail>{
  if(context.actor?.actorType!=='user'||context.actor.actorId!==actorUserId||!isCanonicalId(actorUserId))
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'SPECIALTY_V2_FOUNDER_REQUIRED',
    category:'forbidden',httpStatus:403});
  if(!isCanonicalId(id))invalid('SPECIALTY_V2_ID_INVALID');
  validateReplay(proof);
  const command=normalizeSpecialtyV2Lifecycle(raw),scope=scopeFor(command.type);
  const prior=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
  if(prior)return prior.dto;
  const reader=new SpecialtyV2CatalogReader(this.db),before=await reader.get(id);
  if(!before)throw new DomainError({code:ErrorCode.NotFound,message:'SPECIALTY_V2_NOT_FOUND',category:'not_found',httpStatus:404});
  const isArchive=command.type==='ARCHIVE',required=isArchive?['DRAFT','ACTIVE']:['ARCHIVED'];
  if(!required.includes(before.status))conflict('SPECIALTY_V2_LIFECYCLE_STATE_CONFLICT');
  if(before.version!==command.expectedVersion)conflict('SPECIALTY_V2_VERSION_CONFLICT');

  // The only proven zero-V2-grants cohort before PAP-1518 is a NEVER-PUBLISHED
  // DRAFT. ACTIVE always has a Published snapshot; formerly ACTIVE DRAFT may
  // also carry rights. No synthetic zero count or legacy row remediation.
  if(isArchive){
   const previouslyPublished=await this.db.prepare(
    "SELECT 1 AS found FROM learning_specialty_v2_events WHERE specialty_id=? AND action='PUBLISHED' LIMIT 1"
   ).bind(id).first<{found:number}>();
   if(previouslyPublished)conflict('SPECIALTY_V2_ARCHIVE_GRANT_PROOF_UNAVAILABLE');
   const activeDependent=await this.db.prepare(
    "SELECT 1 AS found FROM learning_specialty_v2_prerequisites p JOIN learning_specialties_v2 s ON s.id=p.specialty_id WHERE p.prerequisite_specialty_id=? AND s.status='ACTIVE' LIMIT 1"
   ).bind(id).first<{found:number}>();
   if(activeDependent)conflict('SPECIALTY_V2_ARCHIVE_ACTIVE_DEPENDENT');
  }

  const at=this.clock().toISOString(),version=command.expectedVersion+1;
  const toStatus=isArchive?'ARCHIVED':'DRAFT';
  const after:SpecialtyV2Detail={...before,status:toStatus,version,updatedAt:at};
  const delta={before,after,source:'HO_FOUNDER_INLINE_STATUS',
   ...(isArchive?{grantSafety:'NEVER_PUBLISHED_NO_V2_GRANT_WRITER'}:{restoreTo:'DRAFT'})};
  // Guards are repeated IN the atomic UPDATE, not only read before it.
  // A concurrent Publish or new dependent cannot slip between preflight and commit.
  const archiveFence=isArchive?
   " AND NOT EXISTS(SELECT 1 FROM learning_specialty_v2_events WHERE specialty_id=? AND action='PUBLISHED')"+
   " AND NOT EXISTS(SELECT 1 FROM learning_specialty_v2_prerequisites p"+
   " JOIN learning_specialties_v2 s ON s.id=p.specialty_id"+
   " WHERE p.prerequisite_specialty_id=? AND s.status='ACTIVE')":'';
  const updateArgs=isArchive?[id,id]:[];
  const actionEvent=isArchive?'ARCHIVED':'RESTORED';
  const statements:D1PreparedStatement[]=[
   this.db.prepare("UPDATE learning_specialties_v2 SET status=?,version=version+1,updated_at=?,updated_by_user_id=? WHERE id=? AND status=? AND version=?"+archiveFence)
    .bind(toStatus,at,actorUserId,id,before.status,command.expectedVersion,...updateArgs),
   this.db.prepare(
    "INSERT INTO learning_specialty_v2_events(id,specialty_id,action,actor_user_id,resulting_version,payload_json,occurred_at) "+
    "SELECT ?,?,?,?,?,CASE WHEN changes()=1 AND EXISTS(SELECT 1 FROM learning_specialties_v2 WHERE id=? AND version=? AND status=? AND updated_at=?) "+
    "THEN ? ELSE json_extract('!','$') END,?"
   ).bind(createCanonicalId<'specialty_event'>(),id,actionEvent,actorUserId,version,id,version,toStatus,at,JSON.stringify(delta),at),
   new AuditRepository(this.db).prepareAppend(
    participationAudit(context,isArchive?'learning.specialty_v2_archived':'learning.specialty_v2_restored',
     'learning_specialty_v2',id,delta,at)),
   receipt(this.db,scope,proof,id,{dto:after},at),
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){
   const again=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
   if(again)return again.dto;
   if(/malformed JSON|UNIQUE constraint|FOREIGN KEY|CHECK constraint|SPECIALTY_V2_|constraint failed|SQLITE_CONSTRAINT/i.test(String(error)))
    conflict('SPECIALTY_V2_LIFECYCLE_CONFLICT');
   throw error;
  }
  const verified=await reader.get(id);
  if(!verified||verified.status!==toStatus||verified.version!==version||
   verified.missionCountDistinct!==before.missionCountDistinct||
   JSON.stringify(verified.levels)!==JSON.stringify(before.levels)||
   JSON.stringify(verified.prerequisiteIds)!==JSON.stringify(before.prerequisiteIds))
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:'SPECIALTY_V2_LIFECYCLE_READBACK_FAILED',
    category:'infrastructure',httpStatus:503});
  return verified;
 }
}
