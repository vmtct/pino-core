/**
 * PAP-1519 / PAP-1491 SPEC-UNLOCK — manual Subscription Specialty Completion V1.
 * Completion is a business checkbox, NOT MissionResult-derived progress.
 * All writes are CAS/idempotent, same-Subscription, Center-authorized upstream.
 */
import type {RequestContext} from '../../../app/request-context';
import {AuditRepository} from '../../../platform/audit/audit-repository';
import {D1AtomicWriter} from '../../../platform/persistence/atomic-writer';
import {createCanonicalId,isCanonicalId,parseCanonicalId} from '../../../platform/ids/canonical-id';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';
import {participationAudit,receipt,replay,validateReplay} from '../../participation/application/participation-support';
import type {SubscriptionSpecialtyGrant,SubscriptionSpecialtySubject} from './subscription-specialty-grant-service';

const scope='learning.subscription.specialty_grant.completion';
type Proof={idempotencyKeyHash:string;requestFingerprint:string};
interface Row {
 id:string;subscription_id:string;specialty_id:string;effective_from_local_date:string;
 completed:number;completed_at:string|null;completed_by_user_id:string|null;
 version:number;created_at:string;created_by_user_id:string;updated_at:string;updated_by_user_id:string;
}
function invalid(message:string):never {
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:'validation',httpStatus:400});
}
function conflict(message:string):never {
 throw new DomainError({code:ErrorCode.Conflict,message,category:'conflict',httpStatus:409});
}
function missing():never {
 throw new DomainError({code:ErrorCode.NotFound,message:'SUBSCRIPTION_SPECIALTY_GRANT_NOT_FOUND',category:'not_found',httpStatus:404});
}
function normalize(raw:unknown):{completed:boolean;expectedVersion:number}{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))
  invalid('SUBSCRIPTION_SPECIALTY_COMPLETION_BODY_INVALID');
 const input=raw as Record<string,unknown>;
 if(Object.keys(input).length!==2||!Object.hasOwn(input,'completed')||
    !Object.hasOwn(input,'expectedVersion'))
  invalid('SUBSCRIPTION_SPECIALTY_COMPLETION_FIELDS_INVALID');
 if(typeof input.completed!=='boolean')invalid('SUBSCRIPTION_SPECIALTY_COMPLETED_BOOLEAN_REQUIRED');
 if(!Number.isSafeInteger(input.expectedVersion)||Number(input.expectedVersion)<1)
  invalid('SUBSCRIPTION_SPECIALTY_EXPECTED_VERSION_INVALID');
 return {completed:input.completed,expectedVersion:Number(input.expectedVersion)};
}
function todayVn(at:Date):string {
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Ho_Chi_Minh',
  year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(at);
 const p=(key:string)=>parts.find(x=>x.type===key)?.value??'';
 return p('year')+'-'+p('month')+'-'+p('day');
}
function dto(row:Row):SubscriptionSpecialtyGrant {
 return {id:row.id,subscriptionId:row.subscription_id,specialtyId:row.specialty_id,
  effectiveFrom:row.effective_from_local_date,completed:row.completed===1,
  completedAt:row.completed_at,completedByUserId:row.completed_by_user_id,
  version:row.version,createdAt:row.created_at,createdByUserId:row.created_by_user_id,
  updatedAt:row.updated_at,updatedByUserId:row.updated_by_user_id};
}
const projection='SELECT id,subscription_id,specialty_id,effective_from_local_date,completed,completed_at,'+
 'completed_by_user_id,version,created_at,created_by_user_id,updated_at,updated_by_user_id '+
 'FROM subscription_specialty_grants WHERE id=? AND subscription_id=?';
export class SubscriptionSpecialtyCompletionService {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async complete(context:RequestContext,actorUserId:string,subject:SubscriptionSpecialtySubject,
  grantId:string,raw:unknown,proof:Proof):Promise<SubscriptionSpecialtyGrant>{
  if(!isCanonicalId(grantId))invalid('SUBSCRIPTION_SPECIALTY_GRANT_ID_INVALID');
  if(context.actor?.actorType!=='user'||context.actor.actorId!==actorUserId||!isCanonicalId(actorUserId))
   invalid('SUBSCRIPTION_SPECIALTY_COMPLETION_ACTOR_INVALID');
  validateReplay(proof);
  const input=normalize(raw);
  const previously=await replay<{dto:SubscriptionSpecialtyGrant}>(this.db,scope,proof);
  if(previously)return previously.dto;
  const row=await this.db.prepare(projection).bind(grantId,subject.id).first<Row>();
  if(!row)missing();
  if(row.version!==input.expectedVersion||Boolean(row.completed)===input.completed)
   conflict('SUBSCRIPTION_SPECIALTY_COMPLETION_VERSION_OR_STATE_CONFLICT');
  const at=this.clock().toISOString(),today=todayVn(this.clock());
  if(at<=row.updated_at)conflict('SUBSCRIPTION_SPECIALTY_COMPLETION_CLOCK_CONFLICT');
  const newVersion=input.expectedVersion+1;
  const completedAt=input.completed?at:null;
  const completedByUserId=input.completed?actorUserId:null;
  const after:SubscriptionSpecialtyGrant={...dto(row),completed:input.completed,
   completedAt,completedByUserId,version:newVersion,updatedAt:at,updatedByUserId:actorUserId};
  // Revalidate *inside* the UPDATE to close Center/Student/Path and expiry TOCTOU.
  // If the UPDATE matches zero rows, event CHECK aborts the entire D1 batch.
  const update=this.db.prepare(
   'UPDATE subscription_specialty_grants SET completed=?,completed_at=?,completed_by_user_id=?,'+
   'version=version+1,updated_at=?,updated_by_user_id=? '+
   'WHERE id=? AND subscription_id=? AND version=? AND completed=? '+
   'AND EXISTS ('+
   'SELECT 1 FROM subscriptions s JOIN centers c ON c.id=s.center_id AND c.status=\'active\' '+
   'JOIN student_profile_identity_view sp ON sp.id=s.student_profile_id AND sp.status=\'ACTIVE\' '+
   'JOIN student_center_affiliations a ON a.center_id=s.center_id AND a.student_profile_id=s.student_profile_id '+
   'JOIN learning_specialties_v2 v ON v.id=subscription_specialty_grants.specialty_id '+
   'AND v.path_program_id=s.path_program_id AND v.status=\'ACTIVE\' '+
   'WHERE s.id=subscription_specialty_grants.subscription_id AND s.center_id=? '+
   'AND s.lifecycle=\'ACTIVE\' AND s.service_starts_on IS NOT NULL '+
   'AND s.service_starts_on<=? AND (s.contractual_ends_on IS NULL OR s.contractual_ends_on>=?) '+
   'AND subscription_specialty_grants.effective_from_local_date<=?)'
  ).bind(input.completed?1:0,completedAt,completedByUserId,at,actorUserId,
   grantId,subject.id,input.expectedVersion,row.completed,
   subject.centerId,today,today,today);
  const event=this.db.prepare(
   'INSERT INTO subscription_specialty_grant_events '+
   '(id,grant_id,action,actor_user_id,resulting_version,payload_json,occurred_at) '+
   'VALUES (?,?,?,?,?,CASE WHEN EXISTS (SELECT 1 FROM subscription_specialty_grants '+
   "WHERE id=? AND subscription_id=? AND version=? AND completed=?) THEN ? ELSE '!' END,?)"
  ).bind(createCanonicalId<'subscription_specialty_event'>(),grantId,
   input.completed?'COMPLETION_CHECKED':'COMPLETION_UNCHECKED',actorUserId,newVersion,
   grantId,subject.id,newVersion,input.completed?1:0,
   JSON.stringify({before:dto(row),after}),at);
  const audit=new AuditRepository(this.db).prepareAppend(
   participationAudit(context,input.completed?'learning.subscription_specialty_completed':
    'learning.subscription_specialty_completion_corrected','subscription_specialty_grant',
    parseCanonicalId<'subscription_specialty_grant'>(grantId),{before:dto(row),after},at));
  const statements=[update,event,audit,receipt(this.db,scope,proof,
   parseCanonicalId<'subscription_specialty_grant'>(grantId),{dto:after},at)];
  try{await new D1AtomicWriter(this.db).commit(statements);}
  catch(error){
   const afterRace=await replay<{dto:SubscriptionSpecialtyGrant}>(this.db,scope,proof);
   if(afterRace)return afterRace.dto;
   const detail=String(error);
   if(detail.includes('SUBSCRIPTION_SPECIALTY_')||detail.includes('CHECK constraint')||
      detail.includes('FOREIGN KEY constraint')||detail.includes('UNIQUE constraint'))
    conflict('SUBSCRIPTION_SPECIALTY_COMPLETION_CONFLICT');
   throw error;
  }
  const persisted=await this.db.prepare(projection).bind(grantId,subject.id).first<Row>();
  if(!persisted||persisted.version!==newVersion||Boolean(persisted.completed)!==input.completed)
   throw new DomainError({code:ErrorCode.DatabaseUnavailable,
    message:'SUBSCRIPTION_SPECIALTY_COMPLETION_READBACK_MISSING',category:'infrastructure',httpStatus:503});
  return dto(persisted);
 }
}
