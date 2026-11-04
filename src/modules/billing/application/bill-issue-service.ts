// PAP-1424 / PAP-1468 / PAP-1362 PLT-BILL-HO — protected atomic Issue.
// MIG-0167 binds any edited-price snapshot to a unique, DB-validated Issue
// intent. Legacy Sales retain the original strict ProductPlan pricing guard.
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {BillingService} from "./billing-service";
import {BillDraftService} from "./bill-draft-service";

type DraftId=CanonicalId<"bill_draft">;
type CenterId=CanonicalId<"center">;
type ActorId=CanonicalId<"access_user">;
type BillId=CanonicalId<"bill">;
interface IssueReceipt {request_fingerprint:string;result_json:string}
interface IssueReceiptValue {draftId:string;billId:string;centerId:string}
export interface IssueBillDraftInput {
 draftId:DraftId;centerId:CenterId;expectedVersion:number;actorUserId:ActorId;
 idempotencyKeyHash:string;requestFingerprint:string;
}
export class BillIssueService {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

 async issue(context:RequestContext,input:IssueBillDraftInput){
   if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||
     !/^[a-f0-9]{64}$/.test(input.idempotencyKeyHash)||
     !/^[a-f0-9]{64}$/.test(input.requestFingerprint))invalid();
   const scope="billing.bill_draft.issue";
   const previous=await this.db.prepare(
     "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?"
   ).bind(scope,input.idempotencyKeyHash).first<IssueReceipt>();
   if(previous)return this.replay(input,previous);
   const drafts=new BillDraftService(this.db,this.clock);
   const preflight=await drafts.preflightIssue(input.draftId,input.centerId);
   if(preflight.expectedVersion!==input.expectedVersion)stale();
   if(!preflight.preflightPass)conflict("Bill Issue preflight blocked: "+preflight.blockers.join(","));
   const draft=await drafts.getByCenter(input.draftId,input.centerId);
   if(draft.version!==input.expectedVersion||draft.status!=="DRAFT")stale();
   const billId=createCanonicalId<"bill">(),at=this.clock().toISOString();
   const auditBill=createAuditEvent(context,"billing.bill_issued","bill",billId,{
     draftId:input.draftId,centerId:input.centerId,payerParentUserId:draft.payerParentUserId,
     netAmountMinor:preflight.netAmountMinor,subscriptionIds:draft.items.map(x=>x.subscriptionId),
   },undefined,at);
   const auditDraft=createAuditEvent(context,"billing.bill_draft_issued","bill_draft",input.draftId,{
     billId,centerId:input.centerId,actorUserId:input.actorUserId,
     expectedVersion:input.expectedVersion,
   },undefined,at);
   const receipt=createCanonicalId<"command_receipt">();
   const authorityId=createCanonicalId<"bill_issue_authorization">();
   const statements:D1PreparedStatement[]=[
     // CAS is in the initial INSERT. If no row is inserted because Draft changed,
     // the mandatory BillItem FK write below aborts the full D1 batch, not leaving
     // any orphan Bill, audit or receipt.
     this.db.prepare("INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,due_on,"+
       "campaign_reference,created_at,updated_at,version) "+
       "SELECT ?,d.payer_parent_user_id,d.currency,d.bill_discount_minor,d.due_on,NULL,?,?,1 "+
       "FROM bill_drafts d WHERE d.id=? AND d.center_id=? AND d.status='DRAFT' AND d.version=? "+
       "AND EXISTS (SELECT 1 FROM centers c WHERE c.id=d.center_id AND c.status='active')")
       .bind(billId,at,at,input.draftId,input.centerId,input.expectedVersion),
     // This provenance is immutable, one-to-one Draft↔Bill and verified by
     // MIG-0167. A missing/stale parent Bill aborts the entire D1 batch.
     this.db.prepare("INSERT INTO bill_issue_authorizations(id,draft_id,bill_id,"+
       "center_id,actor_user_id,expected_draft_version,created_at) VALUES(?,?,?,?,?,?,?)")
       .bind(authorityId,input.draftId,billId,input.centerId,input.actorUserId,
         input.expectedVersion,at),
     ...draft.items.map(item=>this.db.prepare(
       "INSERT INTO bill_items(id,bill_id,product_plan_id,student_profile_id,subscription_id,"+
       "quantity,unit_price_minor,discount_amount_minor,description_snapshot,created_at) "+
       "VALUES(?,?,?,?,?,?,?,?,?,?)"
     ).bind(createCanonicalId<"bill_item">(),billId,item.productPlanId,item.studentProfileId,
       item.subscriptionId,item.quantity,item.unitPriceMinor,item.discountAmountMinor,
       item.descriptionSnapshot,at)),
     // The 0166 trigger checks exact equality of all BillItems to Draft lines,
     // current Guardian, Center and totals before the status is frozen.
     this.db.prepare("UPDATE bill_drafts SET status='ISSUED',issued_bill_id=?,issued_at=?,"+
       "issued_by_user_id=?,updated_by_user_id=?,updated_at=?,version=version+1 "+
       "WHERE id=? AND center_id=? AND status='DRAFT' AND version=?")
       .bind(billId,at,input.actorUserId,input.actorUserId,at,input.draftId,input.centerId,input.expectedVersion),
     new AuditRepository(this.db).prepareAppend(auditBill),
     new AuditRepository(this.db).prepareAppend(auditDraft),
     this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,"+
       "request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)")
       .bind(receipt,scope,input.idempotencyKeyHash,input.requestFingerprint,billId,
         JSON.stringify({draftId:input.draftId,billId,centerId:input.centerId}),at),
   ];
   try{
     const results=await new D1AtomicWriter(this.db).commit(statements);
     if(Number(results[0]?.meta.changes??0)!==1)stale();
     if(Number(results[1]?.meta.changes??0)!==1)stale();
     if(Number(results[2+draft.items.length]?.meta.changes??0)!==1)stale();
   }catch(error){
     const raced=await this.db.prepare(
       "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?"
     ).bind(scope,input.idempotencyKeyHash).first<IssueReceipt>();
     if(raced)return this.replay(input,raced);
     const message=String(error);
     if(message.includes("UNIQUE")||message.includes("BILLING_SALE_PLAN_STALE")||
       message.includes("BILL_DRAFT_ISSUE")||message.includes("BILLING_SALE_AUTHORITY_STALE")||
       message.includes("BILL_DRAFT_INVALID_UPDATE")||
       message.includes("BILL_ISSUE_AUTHORITY")||message.includes("BILL_ISSUE_ITEM")||
       message.includes("FOREIGN KEY"))
       conflict("Bill Issue stale, already billed, or financial authority changed");
     throw error;
   }
   return {draft:await drafts.getByCenter(input.draftId,input.centerId),
     bill:await new BillingService(this.db,this.clock).billSummary(billId)};
 }
 private async replay(input:IssueBillDraftInput,receipt:IssueReceipt){
   if(receipt.request_fingerprint!==input.requestFingerprint)replayConflict();
   const result=JSON.parse(receipt.result_json) as IssueReceiptValue;
   if(result.draftId!==input.draftId||result.centerId!==input.centerId)replayConflict();
   const draft=await new BillDraftService(this.db,this.clock).getByCenter(input.draftId,input.centerId);
   if(draft.status!=="ISSUED"||draft.issuedBillId!==result.billId)conflict("Issued Bill evidence not consistent");
   return {draft,bill:await new BillingService(this.db,this.clock).billSummary(result.billId as BillId)};
 }
}
function fail(code:typeof ErrorCode[keyof typeof ErrorCode],message:string):never{
 throw new DomainError({code,message,category:"conflict",httpStatus:409});
}
function invalid():never{
 throw new DomainError({code:ErrorCode.InvalidInput,message:"Bill Issue version/replay proof invalid",category:"validation",httpStatus:400});
}
function conflict(message:string):never{return fail(ErrorCode.BillingFinancialConflict,message);}
function stale():never{return fail(ErrorCode.BillingStaleVersion,"Bill Draft changed or already issued");}
function replayConflict():never{return fail(ErrorCode.BillingReplayConflict,"Bill Issue idempotency key conflict");}
