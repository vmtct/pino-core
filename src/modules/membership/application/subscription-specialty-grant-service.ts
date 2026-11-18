/**
 * PAP-1518 / PAP-1491 SPEC-UNLOCK — Subscription-owned Specialty Grant V1.
 * Source of ownership is the immutable Core Subscription, NEVER a selected Student.
 * Phase 1 completion is manually confirmed under PAP-1519 (separate writer).
 */
import type {RequestContext} from '../../../app/request-context';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {createCanonicalId,isCanonicalId} from '../../../platform/ids/canonical-id';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import {SpecialtyV2CatalogReader} from '../../catalog/application/specialty-v2-catalog-reader';

const scope='learning.subscription.specialty_grant.create';
type Proof={idempotencyKeyHash:string;requestFingerprint:string};
export interface SubscriptionSpecialtySubject {
 id:string;centerId:string;studentProfileId:string;pathProgramId:string;
 lifecycle:string;serviceStartsOn:string|null;contractualEndsOn:string|null;
}
interface SubjectRow {
 id:string;center_id:string|null;student_profile_id:string;path_program_id:string;
 lifecycle:string;service_starts_on:string|null;contractual_ends_on:string|null;
}
export interface SubscriptionSpecialtyGrant {
 id:string;subscriptionId:string;specialtyId:string;effectiveFrom:string;
 completed:boolean;completedAt:string|null;completedByUserId:string|null;
 version:number;createdAt:string;createdByUserId:string;updatedAt:string;updatedByUserId:string;
}
interface GrantRow {
 id:string;subscription_id:string;specialty_id:string;effective_from_local_date:string;
 completed:number;completed_at:string|null;completed_by_user_id:string|null;
 version:number;created_at:string;created_by_user_id:string;updated_at:string;updated_by_user_id:string;
}
type Input={specialtyId:string;effectiveFrom:string;expectedVersion:0};
function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function conflict(message:string):never{
 throw new DomainError({code:ErrorCode.Conflict,message,category:'conflict',httpStatus:409});
}
function missing():never{
 throw new DomainError({code:ErrorCode.NotFound,message:'SUBSCRIPTION_SPECIALTY_SUBJECT_NOT_FOUND',category:'not_found',httpStatus:404});
}
function parseInput(value:unknown):Input {
 if(!value||typeof value!=='object'||Array.isArray(value))invalid('SUBSCRIPTION_SPECIALTY_GRANT_BODY_INVALID');
 const row=value as Record<string,unknown>;
 if(Object.keys(row).length!==3||!Object.hasOwn(row,'specialtyId')||
    !Object.hasOwn(row,'effectiveFrom')||!Object.hasOwn(row,'expectedVersion'))
   invalid('SUBSCRIPTION_SPECIALTY_GRANT_FIELDS_INVALID');
 if(typeof row.specialtyId!=='string'||!isCanonicalId(row.specialtyId))
   invalid('SUBSCRIPTION_SPECIALTY_ID_INVALID');
 if(typeof row.effectiveFrom!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(row.effectiveFrom)||
   !Number.isFinite(Date.parse(row.effectiveFrom+'T00:00:00.000Z'))||
   new Date(row.effectiveFrom+'T00:00:00.000Z').toISOString().slice(0,10)!==row.effectiveFrom)
   invalid('SUBSCRIPTION_SPECIALTY_EFFECTIVE_DATE_INVALID');
 if(row.expectedVersion!==0)conflict('SUBSCRIPTION_SPECIALTY_CREATE_EXPECTED_VERSION_ZERO');
 return {specialtyId:row.specialtyId,effectiveFrom:row.effectiveFrom,expectedVersion:0};
}
function localDate(clock:Date):string {
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(clock);
 const at=(part:string)=>parts.find(p=>p.type===part)?.value??'';
 return at('year')+'-'+at('month')+'-'+at('day');
}
function map(row:GrantRow):SubscriptionSpecialtyGrant {
 return {id:row.id,subscriptionId:row.subscription_id,specialtyId:row.specialty_id,
  effectiveFrom:row.effective_from_local_date,completed:row.completed===1,
  completedAt:row.completed_at,completedByUserId:row.completed_by_user_id,
  version:row.version,createdAt:row.created_at,createdByUserId:row.created_by_user_id,
  updatedAt:row.updated_at,updatedByUserId:row.updated_by_user_id};
}
export class SubscriptionSpecialtyGrantService {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 /** Ownership is persisted by PAP-1350. Unknown legacy Center records never inherit selected Center. */
 async subject(subscriptionId:string,selectedCenterId:string):Promise<SubscriptionSpecialtySubject>{
  if(!isCanonicalId(subscriptionId)||!isCanonicalId(selectedCenterId))invalid('SUBSCRIPTION_SPECIALTY_ID_INVALID');
  const row=await this.db.prepare(
   'SELECT s.id,s.center_id,s.student_profile_id,s.path_program_id,s.lifecycle,'+
   's.service_starts_on,s.contractual_ends_on FROM subscriptions s '+
   "JOIN centers c ON c.id=s.center_id AND c.status='active' "+
   'WHERE s.id=? AND s.center_id=?'
  ).bind(subscriptionId,selectedCenterId).first<SubjectRow>();
  if(!row||!row.center_id)missing();
  return {id:row.id,centerId:row.center_id,studentProfileId:row.student_profile_id,
   pathProgramId:row.path_program_id,lifecycle:row.lifecycle,
   serviceStartsOn:row.service_starts_on,contractualEndsOn:row.contractual_ends_on};
 }
 async read(subject:SubscriptionSpecialtySubject):Promise<{
   subject:SubscriptionSpecialtySubject;grants:SubscriptionSpecialtyGrant[];
   catalog:Array<{id:string;name:string;pathProgramId:string;alreadyGranted:boolean;
     eligibleForNewGrant:boolean;missingPrerequisiteIds:string[]}>;
 }> {
  const result=await this.db.prepare(
   'SELECT id,subscription_id,specialty_id,effective_from_local_date,completed,completed_at,'+
   'completed_by_user_id,version,created_at,created_by_user_id,updated_at,updated_by_user_id '+
   'FROM subscription_specialty_grants WHERE subscription_id=? ORDER BY effective_from_local_date,id'
  ).bind(subject.id).all<GrantRow>();
  const grants=result.results.map(map);
  const catalog=await new SpecialtyV2CatalogReader(this.db).list({
    pathProgramId:subject.pathProgramId,status:'ACTIVE',limit:100
  });
  const prerequisites=await this.db.prepare(
   'SELECT p.specialty_id,p.prerequisite_specialty_id FROM learning_specialty_v2_prerequisites p '+
   "JOIN learning_specialties_v2 s ON s.id=p.specialty_id WHERE s.path_program_id=? AND s.status='ACTIVE' "+
   'ORDER BY p.specialty_id,p.prerequisite_specialty_id'
  ).bind(subject.pathProgramId).all<{specialty_id:string;prerequisite_specialty_id:string}>();
  const grantBySpecialty=new Map(grants.map(g=>[g.specialtyId,g]));
  const today=localDate(this.clock());
  return {subject,grants,catalog:catalog.map(s=>{
   const missingIds=prerequisites.results.filter(p=>p.specialty_id===s.id).map(p=>p.prerequisite_specialty_id)
    .filter(id=>{const g=grantBySpecialty.get(id);return !g?.completed||g.effectiveFrom>today;});
   const alreadyGranted=grantBySpecialty.has(s.id);
   return {id:s.id,name:s.name,pathProgramId:s.pathProgramId,alreadyGranted,
    eligibleForNewGrant:subject.lifecycle==='ACTIVE'&&!alreadyGranted&&!missingIds.length,
    missingPrerequisiteIds:missingIds};
  })};
 }
 /** PAP-1496: existing BO read entitlement, not HO authority. Only published same-Path records. */
 async readLinkedDetail(subject:SubscriptionSpecialtySubject,specialtyId:string){
  if(!isCanonicalId(specialtyId))invalid('SUBSCRIPTION_SPECIALTY_ID_INVALID');
  const detail=await new SpecialtyV2CatalogReader(this.db).get(specialtyId);
  if(!detail||detail.status!=='ACTIVE'||detail.pathProgramId!==subject.pathProgramId)missing();
  // Re-attest durable ownership and publication after the multi-query catalog projection.
  const checked=await this.subject(subject.id,subject.centerId);
  const current=await this.db.prepare("SELECT id FROM learning_specialties_v2 WHERE id=? AND path_program_id=? AND status='ACTIVE' AND version=?")
   .bind(specialtyId,checked.pathProgramId,detail.version).first<{id:string}>();
  if(!current||checked.pathProgramId!==subject.pathProgramId)missing();
  return detail;
 }
 async grant(context:RequestContext,actorUserId:string,subject:SubscriptionSpecialtySubject,
             raw:unknown,proof:Proof):Promise<SubscriptionSpecialtyGrant>{
  if(context.actor?.actorType!=='user'||context.actor.actorId!==actorUserId||
     !isCanonicalId(actorUserId))invalid('SUBSCRIPTION_SPECIALTY_ACTOR_INVALID');
  validateReplay(proof);
  const input=parseInput(raw);
  const prior=await replay<{dto:SubscriptionSpecialtyGrant}>(this.db,scope,proof);
  if(prior)return prior.dto;
  const today=localDate(this.clock());
  if(input.effectiveFrom<today)invalid('SUBSCRIPTION_SPECIALTY_BACKDATE_NOT_ALLOWED');
  if(subject.lifecycle!=='ACTIVE'||!subject.serviceStartsOn||
     input.effectiveFrom<subject.serviceStartsOn||
     (subject.contractualEndsOn!==null&&input.effectiveFrom>subject.contractualEndsOn))
    conflict('SUBSCRIPTION_SPECIALTY_SUBSCRIPTION_NOT_EFFECTIVE');
  const catalog=await this.db.prepare(
   "SELECT id FROM learning_specialties_v2 WHERE id=? AND status='ACTIVE' AND path_program_id=?"
  ).bind(input.specialtyId,subject.pathProgramId).first<{id:string}>();
  if(!catalog)conflict('SUBSCRIPTION_SPECIALTY_PATH_OR_PUBLICATION_INVALID');
  const existing=await this.db.prepare(
   'SELECT id FROM subscription_specialty_grants WHERE subscription_id=? AND specialty_id=?'
  ).bind(subject.id,input.specialtyId).first<{id:string}>();
  if(existing)conflict('SUBSCRIPTION_SPECIALTY_ALREADY_GRANTED');
  const id=createCanonicalId<'subscription_specialty_grant'>(),at=this.clock().toISOString();
  const dto:SubscriptionSpecialtyGrant={id,subscriptionId:subject.id,specialtyId:input.specialtyId,
   effectiveFrom:input.effectiveFrom,completed:false,completedAt:null,completedByUserId:null,
   version:1,createdAt:at,createdByUserId:actorUserId,updatedAt:at,updatedByUserId:actorUserId};
  const statements=[
   this.db.prepare(
    'INSERT INTO subscription_specialty_grants '+
    '(id,subscription_id,specialty_id,effective_from_local_date,completed,version,created_at,'+
    'created_by_user_id,updated_at,updated_by_user_id) VALUES (?,?,?,?,0,1,?,?,?,?)'
   ).bind(id,subject.id,input.specialtyId,input.effectiveFrom,at,actorUserId,at,actorUserId),
   this.db.prepare(
    'INSERT INTO subscription_specialty_grant_events '+
    '(id,grant_id,action,actor_user_id,resulting_version,payload_json,occurred_at) '+
    "VALUES (?,?, 'GRANT_CREATED',?,1,?,?)"
   ).bind(createCanonicalId<'subscription_specialty_event'>(),id,actorUserId,
      JSON.stringify({before:null,after:dto}),at),
   new AuditRepository(this.db).prepareAppend(
    participationAudit(context,'learning.subscription_specialty_grant_created',
      'subscription_specialty_grant',id,{after:dto},at)),
   receipt(this.db,scope,proof,id,{dto},at)
  ];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){
   const priorAfterRace=await replay<{dto:SubscriptionSpecialtyGrant}>(this.db,scope,proof);
   if(priorAfterRace)return priorAfterRace.dto;
   const detail=String(error);
   if(detail.includes('SUBSCRIPTION_SPECIALTY_')||detail.includes('UNIQUE constraint')||
      detail.includes('FOREIGN KEY constraint')||detail.includes('CHECK constraint'))
     conflict('SUBSCRIPTION_SPECIALTY_GRANT_CONFLICT');
   throw error;
  }
  const persisted=await this.db.prepare(
   'SELECT id,subscription_id,specialty_id,effective_from_local_date,completed,completed_at,'+
   'completed_by_user_id,version,created_at,created_by_user_id,updated_at,updated_by_user_id '+
   'FROM subscription_specialty_grants WHERE id=? AND subscription_id=?'
  ).bind(id,subject.id).first<GrantRow>();
  if(!persisted)throw new DomainError({code:ErrorCode.DatabaseUnavailable,
   message:'SUBSCRIPTION_SPECIALTY_GRANT_READBACK_MISSING',category:'infrastructure',httpStatus:503});
  return map(persisted);
 }
}
