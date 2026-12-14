import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {canonicalLocalDate} from "../../delivery/domain/calendar-exclusion";
import {requiredText,type SubscriptionId} from "../domain/commercial";
import {membershipAudit,invalidState,notFound} from "./commercial-support";

const scopePrefix="membership.subscription.contract_end.edit.v";
export interface ContractEndEditInput {
  subscriptionId:SubscriptionId;centerId:CanonicalId<"center">;expectedVersion:number;
  contractualEndsOn:string;reason:string;idempotencyKeyHash:string;requestFingerprint:string;
}
export interface ContractEndEditResult {
  subscriptionId:SubscriptionId;centerId:CanonicalId<"center">;previousContractualEndsOn:string;
  contractualEndsOn:string;version:number;editedAt:string;
}
type OwnerRow={lifecycle:string;service_starts_on:string|null;contractual_starts_on:string|null;contractual_ends_on:string|null;version:number;time_zone:string;center_status:string};

// PAP-1352. The authenticated transport must authorize this exact Center and Path
// before calling, including for replay. No Bill, ledger, placement or lifecycle write.
export class SubscriptionContractEndService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  private owner(input:ContractEndEditInput){
    return this.db.prepare("SELECT s.lifecycle,s.service_starts_on,s.contractual_starts_on,s.contractual_ends_on,s.version,c.time_zone,c.status AS center_status FROM subscriptions s JOIN centers c ON c.id=s.center_id WHERE s.id=? AND s.center_id=?")
      .bind(input.subscriptionId,input.centerId).first<OwnerRow>();
  }
  private async replay(input:ContractEndEditInput):Promise<ContractEndEditResult|null>{
    const rows=(await this.db.prepare("SELECT subject_id,request_fingerprint,result_json FROM command_receipts WHERE command_scope LIKE ? AND idempotency_key_hash=? LIMIT 2")
      .bind(scopePrefix+"%",input.idempotencyKeyHash).all<{subject_id:string;request_fingerprint:string;result_json:string}>()).results;
    if(!rows.length)return null;
    if(rows.length!==1||rows[0]!.subject_id!==input.subscriptionId||rows[0]!.request_fingerprint!==input.requestFingerprint)conflict("Idempotency key was reused with a different request");
    const result=JSON.parse(rows[0]!.result_json) as ContractEndEditResult;
    if(result.centerId!==input.centerId||result.subscriptionId!==input.subscriptionId||result.version!==input.expectedVersion+1||result.contractualEndsOn!==input.contractualEndsOn)conflict("Contract end edit receipt conflicts with the requested record");
    return result;
  }
  async edit(context:RequestContext,input:ContractEndEditInput):Promise<ContractEndEditResult>{
    if(context.actor?.actorType!=="user"&&context.actor?.actorType!=="founder")
      throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Authenticated operator required",category:"forbidden",httpStatus:403});
    if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||input.expectedVersion===Number.MAX_SAFE_INTEGER||
      !/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(input.requestFingerprint))
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Expected version and SHA256 idempotency evidence are required",category:"validation",httpStatus:400});
    const current=await this.owner(input);
    if(!current)notFound("Subscription in selected Center");
    const prior=await this.replay(input);if(prior)return prior;
    const end=canonicalLocalDate(input.contractualEndsOn,"contractualEndsOn"),reason=requiredText(input.reason,"reason");
    if(current.version!==input.expectedVersion)conflict("Subscription version changed; reload before editing");
    if(current.center_status!=="active"||current.lifecycle!=="ACTIVE"||!current.service_starts_on||!current.contractual_ends_on)
      invalidState("Only an active, known-date contract in an active Center can be edited");
    const previous=canonicalLocalDate(current.contractual_ends_on,"previousContractualEndsOn");
    const now=this.clock(),at=now.toISOString();
    const parts=new Intl.DateTimeFormat("en-CA",{timeZone:current.time_zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
    const get=(type:Intl.DateTimeFormatPartTypes)=>parts.find(p=>p.type===type)?.value;
    const today=canonicalLocalDate(get("year")+"-"+get("month")+"-"+get("day"));
    // Conservative pending explicit historical correction/expired-extension policy.
    if(previous<today||end<today)invalidState("Expired or historical contract date changes require separate admission");
    if(end<current.service_starts_on||(current.contractual_starts_on!==null&&end<current.contractual_starts_on))
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Contractual end must not precede either start date",category:"validation",httpStatus:400});
    if(end===previous)throw new DomainError({code:ErrorCode.InvalidInput,message:"Contractual end is unchanged",category:"validation",httpStatus:400});
    const result:ContractEndEditResult={subscriptionId:input.subscriptionId,centerId:input.centerId,previousContractualEndsOn:previous,contractualEndsOn:end,version:current.version+1,editedAt:at};
    const scope=scopePrefix+input.expectedVersion;
    const audit=membershipAudit(context,"membership.subscription_contractual_end_changed","subscription",input.subscriptionId,{...result,reason,previousVersion:current.version},at);
    try{
      const results=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE subscriptions SET contractual_ends_on=?,updated_at=?,version=version+1 WHERE id=? AND center_id=? AND lifecycle='ACTIVE' AND version=? AND contractual_ends_on=? AND NOT EXISTS(SELECT 1 FROM command_receipts WHERE command_scope LIKE ? AND idempotency_key_hash=?) AND EXISTS(SELECT 1 FROM centers WHERE id=? AND status='active' AND time_zone=?)")
          .bind(end,at,input.subscriptionId,input.centerId,input.expectedVersion,previous,scopePrefix+"%",input.idempotencyKeyHash,input.centerId,current.time_zone),
        this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(CASE WHEN changes()=1 THEN ? ELSE NULL END,?,?,?,?,?,?)")
          .bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,input.subscriptionId,JSON.stringify(result),at),
        new AuditRepository(this.db).prepareAppend(audit),
      ]);
      if(Number(results[0]?.meta.changes??0)!==1)conflict("Subscription changed during edit");
    }catch(error){
      const raced=await this.replay(input);if(raced)return raced;
      const latest=await this.owner(input);
      if(!latest||latest.version!==current.version||latest.lifecycle!==current.lifecycle||latest.contractual_ends_on!==previous||latest.center_status!=="active"||latest.time_zone!==current.time_zone)conflict("Subscription changed during edit");
      throw error;
    }
    return result;
  }
}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
