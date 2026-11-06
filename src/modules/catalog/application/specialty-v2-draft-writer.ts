/** PAP-1493 / PAP-1491 SPEC-UNLOCK: bounded Founder DRAFT creation only.
 * No publish, membership edits, Student grant, Result or commercial V1 writes.
 */
import type {RequestContext} from '../../../app/request-context';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {createCanonicalId,isCanonicalId} from '../../../platform/ids/canonical-id';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import type {SpecialtyV2Detail} from './specialty-v2-catalog-reader';
import {SpecialtyV2CatalogReader} from './specialty-v2-catalog-reader';

export interface SpecialtyV2DraftProof {idempotencyKeyHash:string;requestFingerprint:string}
const scope='learning.specialty.v2.create';
function invalid(message:string):never {
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function conflict(message:string):never {
 throw new DomainError({code:ErrorCode.Conflict,message,category:'conflict',httpStatus:409});
}
interface NormalizedDraft {
 pathProgramId:string;name:string;description:string|null;tags:string[];
}
function normalized(input:unknown):NormalizedDraft {
 if(!input||typeof input!=='object'||Array.isArray(input))invalid('SPECIALTY_V2_DRAFT_BODY_INVALID');
 const row=input as Record<string,unknown>;
 for(const k of Object.keys(row))
  if(!['pathProgramId','name','description','tags','status'].includes(k))
   invalid('SPECIALTY_V2_DRAFT_FIELD_NOT_ALLOWED');
 if(row.status!==undefined&&row.status!=='DRAFT')invalid('SPECIALTY_V2_PUBLISH_NOT_READY');
 if(typeof row.pathProgramId!=='string'||!isCanonicalId(row.pathProgramId))
  invalid('SPECIALTY_V2_PATH_INVALID');
 if(typeof row.name!=='string'||row.name.trim().length<3||row.name.trim().length>160)
  invalid('SPECIALTY_V2_NAME_INVALID');
 const description=row.description===undefined||row.description===null?null:row.description;
 if(description!==null&&(typeof description!=='string'||description.length>4000))
  invalid('SPECIALTY_V2_DESCRIPTION_INVALID');
 const rawTags=row.tags??[];
 if(!Array.isArray(rawTags)||rawTags.length>20||
    !rawTags.every(t=>typeof t==='string'&&t===t.trim()&&t.length>=1&&t.length<=48))
  invalid('SPECIALTY_V2_TAGS_INVALID');
 const tags=rawTags as string[];
 const distinct=new Set(tags.map(t=>t.normalize('NFD').toLocaleLowerCase('vi')));
 if(distinct.size!==tags.length)invalid('SPECIALTY_V2_TAG_DUPLICATE');
 return {pathProgramId:row.pathProgramId,name:row.name.trim(),
  description:description===null?null:description.trim(),tags};
}
export class SpecialtyV2DraftWriter {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async createDraft(context:RequestContext,actorUserId:string,raw:unknown,proof:SpecialtyV2DraftProof):Promise<SpecialtyV2Detail>{
  if(context.actor?.actorType!=='user'||context.actor.actorId!==actorUserId||!isCanonicalId(actorUserId))
   throw new DomainError({code:ErrorCode.AccessPermissionDenied,
    message:'SPECIALTY_V2_FOUNDER_REQUIRED',category:'forbidden',httpStatus:403});
  validateReplay(proof);
  // Validate payload even for replay. The fingerprint also includes the HTTP command.
  const input=normalized(raw);
  const prior=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
  if(prior)return prior.dto;
  const path=await this.db.prepare("SELECT id FROM path_programs WHERE id=? AND status='ACTIVE'")
   .bind(input.pathProgramId).first<{id:string}>();
  if(!path)invalid('SPECIALTY_V2_PATH_NOT_ACTIVE');
  const id=createCanonicalId<'learning_specialty_v2'>(),at=this.clock().toISOString();
  const dto:SpecialtyV2Detail={id,pathProgramId:input.pathProgramId,name:input.name,
   description:input.description,status:'DRAFT',tags:input.tags,version:1,
   missionCountDistinct:0,prerequisiteIds:[],levels:[]};
  const statements=[
   this.db.prepare("INSERT INTO learning_specialties_v2(id,path_program_id,name,description,status,tags_json,version,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,?,'DRAFT',?,1,?,?,?,?)")
    .bind(id,input.pathProgramId,input.name,input.description,JSON.stringify(input.tags),at,at,actorUserId,actorUserId),
   this.db.prepare('INSERT INTO learning_specialty_v2_events(id,specialty_id,action,actor_user_id,resulting_version,payload_json,occurred_at) VALUES(?,?,?,?,1,?,?)')
    .bind(createCanonicalId<'specialty_event'>(),id,'DRAFT_CREATED',actorUserId,JSON.stringify({after:dto}),at),
   new AuditRepository(this.db).prepareAppend(
    participationAudit(context,'learning.specialty_v2_draft_created','learning_specialty_v2',id,{after:dto},at)),
   receipt(this.db,scope,proof,id,{dto},at),
  ];
  try {
   await new D1AtomicWriter(this.db).commit(statements);
  }catch(error){
   const again=await replay<{dto:SpecialtyV2Detail}>(this.db,scope,proof);
   if(again)return again.dto;
   const message=String(error);
   if(message.includes('SPECIALTY_V2_PATH_NOT_ACTIVE'))invalid('SPECIALTY_V2_PATH_NOT_ACTIVE');
   if(message.includes('UNIQUE constraint'))conflict('SPECIALTY_V2_DRAFT_CONFLICT');
   throw error;
  }
  const check=await new SpecialtyV2CatalogReader(this.db).get(id);
  if(!check||check.version!==1||check.status!=='DRAFT')
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,message:'SPECIALTY_V2_CREATE_READBACK_MISSING',category:'infrastructure',httpStatus:503});
  return check;
 }
}
