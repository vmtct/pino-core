import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {localDate,requiredText,type Subscription,type SubscriptionId} from "../domain/commercial";
import type {Enrollment,EnrollmentId} from "../domain/enrollment";
import {EnrollmentService} from "./enrollment-service";
import {invalidState,notFound} from "./commercial-support";
import {SubscriptionService} from "./subscription-service";

const SCOPE="membership.subscription.neutralize";
interface ReceiptRow{request_fingerprint:string;result_json:string}
interface EnrollmentRow{id:string;effective_from_local_date:string;effective_until_exclusive_local_date:string|null;ended_at:string|null;version:number;running_class_id:string}

export interface SubscriptionNeutralizationInput{
  expectedVersion:number;
  releaseLocalDate:string;
  reason:string;
  cancelledByUserId:CanonicalId<"access_user">;
  idempotencyKeyHash:string;
  requestFingerprint:string;
}
export interface SubscriptionNeutralizationResult{
  subscription:Subscription;
  enrollments:Enrollment[];
  endedEnrollmentIds:EnrollmentId[];
  releasedEnrollmentCount:number;
  releaseLocalDate:string;
}

export class SubscriptionNeutralizationService{
  private readonly subscriptions:SubscriptionService;
  private readonly enrollments:EnrollmentService;
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){
    this.subscriptions=new SubscriptionService(db,clock);
    this.enrollments=new EnrollmentService(db,clock);
  }

  async neutralize(context:RequestContext,id:SubscriptionId,input:SubscriptionNeutralizationInput):Promise<SubscriptionNeutralizationResult>{
    validateReplay(input);
    const replay=await this.replay(input.idempotencyKeyHash,input.requestFingerprint);
    if(replay)return this.result(id,replay.releaseLocalDate,replay.endedEnrollmentIds);

    const current=await this.subscriptions.get(id);
    if(!current)notFound("Subscription");
    if(!["ACTIVE","DRAFT"].includes(current.lifecycle)||current.version!==input.expectedVersion)invalidState();

    const releaseLocalDate=localDate(input.releaseLocalDate,"releaseLocalDate");
    const reason=requiredText(input.reason,"reason");
    const at=this.clock().toISOString();
    const rows=(await this.db.prepare(`SELECT id,effective_from_local_date,effective_until_exclusive_local_date,ended_at,version,running_class_id FROM enrollments WHERE subscription_id=? ORDER BY effective_from_local_date,running_class_id,id`).bind(id).all<EnrollmentRow>()).results;
    const candidates=rows.filter(row=>row.ended_at===null&&canShorten(row,releaseLocalDate));
    const endedEnrollmentIds=candidates.map(row=>parseCanonicalId<"enrollment">(row.id));
    const candidateIdentitySet=endedEnrollmentIds.slice().sort().join("|");
    const nextVersion=input.expectedVersion+1;
    const exactCancel=`EXISTS(SELECT 1 FROM subscriptions s WHERE s.id=? AND s.lifecycle='CANCELLED' AND s.version=? AND s.cancelled_at=? AND s.cancelled_by_user_id=?)`;
    const exactCandidateSet=`COALESCE((SELECT group_concat(candidate_id,'|') FROM (SELECT e.id candidate_id FROM enrollments e WHERE e.subscription_id=? AND e.ended_at IS NULL AND (e.effective_until_exclusive_local_date IS NULL OR (CASE WHEN ?>e.effective_from_local_date THEN ? ELSE date(e.effective_from_local_date,'+1 day') END)<e.effective_until_exclusive_local_date) ORDER BY e.id)),'')=?`;

    const statements:D1PreparedStatement[]=[
      this.db.prepare(`UPDATE subscriptions SET lifecycle='CANCELLED',cancelled_by_user_id=?,cancelled_at=?,cancellation_reason=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND lifecycle IN ('ACTIVE','DRAFT') AND ${exactCandidateSet}`)
        .bind(input.cancelledByUserId,at,reason,at,id,input.expectedVersion,id,releaseLocalDate,releaseLocalDate,candidateIdentitySet),
      this.db.prepare(`UPDATE enrollments SET effective_until_exclusive_local_date=CASE WHEN ?>effective_from_local_date THEN ? ELSE date(effective_from_local_date,'+1 day') END,ended_at=?,ended_by_user_id=?,end_reason=?,updated_at=?,version=version+1 WHERE subscription_id=? AND ended_at IS NULL AND (effective_until_exclusive_local_date IS NULL OR (CASE WHEN ?>effective_from_local_date THEN ? ELSE date(effective_from_local_date,'+1 day') END)<effective_until_exclusive_local_date) AND ${exactCancel}`)
        .bind(releaseLocalDate,releaseLocalDate,at,input.cancelledByUserId,reason,at,id,releaseLocalDate,releaseLocalDate,id,nextVersion,at,input.cancelledByUserId),
      conditionalAudit(this.db,context,"membership.subscription_cancelled","subscription",id,{reason,releaseLocalDate,neutralized:true},at,exactCancel,[id,nextVersion,at,input.cancelledByUserId]),
    ];
    for(const row of candidates){
      const enrollmentId=parseCanonicalId<"enrollment">(row.id);
      const until=safeUntil(row.effective_from_local_date,releaseLocalDate);
      statements.push(conditionalAudit(this.db,context,"membership.enrollment_ended","enrollment",enrollmentId,{subscriptionId:id,runningClassId:row.running_class_id,effectiveUntilExclusiveLocalDate:until,reason,neutralized:true},at,
        `EXISTS(SELECT 1 FROM enrollments WHERE id=? AND version=? AND ended_at=? AND ended_by_user_id=? AND end_reason=?)`,
        [enrollmentId,row.version+1,at,input.cancelledByUserId,reason]));
    }
    const receiptResult={subscriptionId:id,releaseLocalDate,endedEnrollmentIds,releasedEnrollmentCount:candidates.length};
    statements.push(conditionalReceipt(this.db,input.idempotencyKeyHash,input.requestFingerprint,id,receiptResult,at,exactCancel,[id,nextVersion,at,input.cancelledByUserId]));

    const results=await new D1AtomicWriter(this.db).commit(statements);
    if(Number(results[0]?.meta.changes??0)!==1)invalidState();
    return this.result(id,releaseLocalDate,endedEnrollmentIds);
  }

  private async result(id:SubscriptionId,releaseLocalDate:string,endedEnrollmentIds:EnrollmentId[]):Promise<SubscriptionNeutralizationResult>{
    const subscription=await this.subscriptions.get(id);
    if(!subscription)notFound("Subscription");
    const enrollments=await this.enrollments.listForSubscription(id);
    return{subscription,enrollments,endedEnrollmentIds,releasedEnrollmentCount:endedEnrollmentIds.length,releaseLocalDate};
  }

  private async replay(key:string,fingerprint:string):Promise<{releaseLocalDate:string;endedEnrollmentIds:EnrollmentId[]}|null>{
    const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(SCOPE,key).first<ReceiptRow>();
    if(!row)return null;
    if(row.request_fingerprint!==fingerprint)throw new DomainError({code:ErrorCode.Conflict,message:"Idempotency key was reused with a different request",category:"conflict",httpStatus:409});
    const parsed=JSON.parse(row.result_json) as {releaseLocalDate:string;endedEnrollmentIds:string[]};
    return{releaseLocalDate:parsed.releaseLocalDate,endedEnrollmentIds:parsed.endedEnrollmentIds.map(value=>parseCanonicalId<"enrollment">(value))};
  }
}

function validateReplay(input:{idempotencyKeyHash:string;requestFingerprint:string}){
  if(!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(input.requestFingerprint))
    throw new DomainError({code:ErrorCode.InvalidInput,message:"Idempotency values must be lowercase SHA-256 hashes",category:"validation",httpStatus:400});
}
function safeUntil(from:string,release:string){return release>from?release:addDays(from,1);}
function canShorten(row:EnrollmentRow,release:string){const until=safeUntil(row.effective_from_local_date,release);return row.effective_until_exclusive_local_date===null||until<row.effective_until_exclusive_local_date;}
function addDays(value:string,days:number){const date=new Date(`${value}T00:00:00.000Z`);date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);}
function conditionalAudit(db:D1Database,context:RequestContext,action:string,type:string,id:CanonicalId,payload:Record<string,unknown>,at:string,predicate:string,args:unknown[]){
  const event=createAuditEvent(context,action,type,id,payload,undefined,at);
  return db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${predicate}`)
    .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,...args);
}
function conditionalReceipt(db:D1Database,key:string,fingerprint:string,id:SubscriptionId,result:Record<string,unknown>,at:string,predicate:string,args:unknown[]){
  return db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE ${predicate}`)
    .bind(createCanonicalId<"command_receipt">(),SCOPE,key,fingerprint,id,JSON.stringify(result),at,...args);
}
