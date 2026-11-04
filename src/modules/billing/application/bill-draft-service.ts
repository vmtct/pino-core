// PAP-1424 / PAP-1362 PLT-BILL-HO — BO draft-only CRU. No Issue or payments here.
import type {RequestContext} from "../../../app/request-context";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode,type ErrorCode as BillingErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";

type CenterId=CanonicalId<"center">;
type ParentId=CanonicalId<"parent_user">;
type ActorId=CanonicalId<"access_user">;
type DraftId=CanonicalId<"bill_draft">;

interface DraftRow {
 id:DraftId;center_id:CenterId;payer_parent_user_id:ParentId;
 currency:"VND";status:"DRAFT"|"ISSUED";bill_discount_minor:number;
 due_on:string|null;note:string;issued_bill_id:string|null;
 created_at:string;updated_at:string;version:number;
 idempotency_key_hash:string;request_fingerprint:string;
}
interface LineRow {
 id:string;subscription_id:string;student_profile_id:string;product_plan_id:string;
 quantity:number;unit_price_minor:number;discount_amount_minor:number;description_snapshot:string;
}
export interface BillDraftView {
 id:DraftId;centerId:CenterId;payerParentUserId:ParentId;status:"DRAFT"|"ISSUED";
 currency:"VND";billDiscountMinor:number;dueOn:string|null;note:string;
 issuedBillId:string|null;createdAt:string;updatedAt:string;version:number;
 items:Array<{id:string;subscriptionId:string;studentProfileId:string;productPlanId:string;
   quantity:number;unitPriceMinor:number;discountAmountMinor:number;descriptionSnapshot:string}>;
}
export interface CreateBillDraftInput {
 centerId:CenterId;payerParentUserId:ParentId;billDiscountMinor:number;
 dueOn:string|null;note:string;actorUserId:ActorId;
 idempotencyKeyHash:string;requestFingerprint:string;
}
export interface UpdateBillDraftInput {
 expectedVersion:number;billDiscountMinor:number;dueOn:string|null;
 note:string;actorUserId:ActorId;
}
export class BillDraftService {
 constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
 async listByCenter(centerId:CenterId):Promise<BillDraftView[]> {
   const rows=(await this.db.prepare(
     "SELECT * FROM bill_drafts WHERE center_id=? ORDER BY updated_at DESC,id DESC LIMIT 100"
   ).bind(centerId).all<DraftRow>()).results;
   return Promise.all(rows.map(row=>this.toView(row)));
 }
 async getByCenter(id:DraftId,centerId:CenterId):Promise<BillDraftView> {
   const row=await this.db.prepare("SELECT * FROM bill_drafts WHERE id=? AND center_id=?")
     .bind(id,centerId).first<DraftRow>();
   if(!row)fail(ErrorCode.NotFound,"Bill Draft not found",404);
   return this.toView(row);
 }
 async create(context:RequestContext,input:CreateBillDraftInput):Promise<BillDraftView> {
   validateReplay(input);
   const existing=await this.db.prepare("SELECT * FROM bill_drafts WHERE idempotency_key_hash=?")
      .bind(input.idempotencyKeyHash).first<DraftRow>();
   if(existing)return this.replay(existing,input);
   const due=localDateOrNull(input.dueOn),note=validNote(input.note),discount=money(input.billDiscountMinor);
   const [center,parent]=await Promise.all([
     this.db.prepare("SELECT id FROM centers WHERE id=? AND status='ACTIVE'").bind(input.centerId).first(),
     this.db.prepare("SELECT id FROM parent_users WHERE id=? AND status='ACTIVE'").bind(input.payerParentUserId).first(),
   ]);
   if(!center||!parent)fail(ErrorCode.BillingPayerStudentMismatch,"Active Center and Payer Parent are required",403);
   const id=createCanonicalId<"bill_draft">(),at=this.clock().toISOString();
   try{
     await new D1AtomicWriter(this.db).commit([
       this.db.prepare("INSERT INTO bill_drafts(id,center_id,payer_parent_user_id,currency,status,bill_discount_minor,due_on,note,created_by_user_id,updated_by_user_id,idempotency_key_hash,request_fingerprint,created_at,updated_at,version) VALUES(?,?,?,'VND','DRAFT',?,?,?,?,?,?,?, ?,?,1)")
        .bind(id,input.centerId,input.payerParentUserId,discount,due,note,input.actorUserId,input.actorUserId,input.idempotencyKeyHash,input.requestFingerprint,at,at),
       new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"billing.bill_draft_created","bill_draft",id,
         {centerId:input.centerId,payerParentUserId:input.payerParentUserId,billDiscountMinor:discount,dueOn:due},undefined,at)),
     ]);
   }catch(error){
     const raced=await this.db.prepare("SELECT * FROM bill_drafts WHERE idempotency_key_hash=?")
       .bind(input.idempotencyKeyHash).first<DraftRow>();
     if(raced)return this.replay(raced,input);
     throw error;
   }
   return this.getByCenter(id,input.centerId);
 }
 async update(context:RequestContext,id:DraftId,centerId:CenterId,input:UpdateBillDraftInput):Promise<BillDraftView> {
   const prior=await this.db.prepare("SELECT * FROM bill_drafts WHERE id=? AND center_id=?")
     .bind(id,centerId).first<DraftRow>();
   if(!prior)fail(ErrorCode.NotFound,"Bill Draft not found",404);
   if(prior.status!=="DRAFT"||prior.version!==input.expectedVersion)stale();
   const due=localDateOrNull(input.dueOn),note=validNote(input.note),discount=money(input.billDiscountMinor),
     at=this.clock().toISOString();
   const e=createAuditEvent(context,"billing.bill_draft_updated","bill_draft",id,
     {centerId,billDiscountMinor:discount,dueOn:due,version:input.expectedVersion+1},undefined,at);
   try{
     const results=await new D1AtomicWriter(this.db).commit([
       this.db.prepare("UPDATE bill_drafts SET due_on=?,note=?,bill_discount_minor=?,updated_by_user_id=?,updated_at=?,version=version+1 WHERE id=? AND center_id=? AND status='DRAFT' AND version=?")
         .bind(due,note,discount,input.actorUserId,at,id,centerId,input.expectedVersion),
       this.db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1")
         .bind(e.id,e.occurredAt,e.requestId,e.actorType,e.actorId,e.action,e.subjectType,e.subjectId,e.outcome,e.environment,JSON.stringify(e.payload),e.schemaVersion),
     ]);
     if(Number(results[0]?.meta.changes??0)!==1)stale();
   }catch(error){
     if(String(error).includes("BILL_DRAFT_INVALID_UPDATE"))stale();
     throw error;
   }
   return this.getByCenter(id,centerId);
 }
 private async replay(row:DraftRow,input:CreateBillDraftInput):Promise<BillDraftView> {
   if(row.request_fingerprint!==input.requestFingerprint||row.center_id!==input.centerId||
     row.payer_parent_user_id!==input.payerParentUserId)
     fail(ErrorCode.BillingReplayConflict,"Idempotency key reused with a different request",409);
   return this.getByCenter(row.id,input.centerId);
 }
 private async toView(row:DraftRow):Promise<BillDraftView> {
   const items=(await this.db.prepare("SELECT * FROM bill_draft_items WHERE bill_draft_id=? ORDER BY created_at,id")
      .bind(row.id).all<LineRow>()).results;
   return {id:row.id,centerId:row.center_id,payerParentUserId:row.payer_parent_user_id,
     status:row.status,currency:row.currency,billDiscountMinor:row.bill_discount_minor,
     dueOn:row.due_on,note:row.note,issuedBillId:row.issued_bill_id,
     createdAt:row.created_at,updatedAt:row.updated_at,version:row.version,
     items:items.map(item=>({id:item.id,subscriptionId:item.subscription_id,
       studentProfileId:item.student_profile_id,productPlanId:item.product_plan_id,
       quantity:item.quantity,unitPriceMinor:item.unit_price_minor,
       discountAmountMinor:item.discount_amount_minor,descriptionSnapshot:item.description_snapshot}))};
 }
}
function money(x:number):number{
 if(!Number.isSafeInteger(x)||x<0)fail(ErrorCode.InvalidInput,"Bill discount must be a non-negative integer",400);
 return x;
}
function validNote(x:string):string{
 if(typeof x!=="string"||x.length>2000)fail(ErrorCode.InvalidInput,"Bill Draft note must be 0-2000 chars",400);
 return x.trim();
}
function localDateOrNull(x:string|null):string|null {
 if(x===null)return null;
 if(typeof x!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(x))fail(ErrorCode.InvalidInput,"Due date must be YYYY-MM-DD",400);
 const date=new Date(x+"T00:00:00.000Z");
 if(Number.isNaN(date.valueOf())||date.toISOString().slice(0,10)!==x)fail(ErrorCode.InvalidInput,"Due date is invalid",400);
 return x;
}
function validateReplay(v:CreateBillDraftInput):void {
 if(!/^[a-f0-9]{64}$/.test(v.idempotencyKeyHash)||!/^[a-f0-9]{64}$/.test(v.requestFingerprint))
   fail(ErrorCode.InvalidInput,"Idempotency proof must be SHA-256",400);
}
function stale():never {
 return fail(ErrorCode.BillingStaleVersion,"Bill Draft is stale or already issued",409);
}
function fail(code:BillingErrorCode,message:string,httpStatus:number):never{
 throw new DomainError({code,message,category:httpStatus===403?"forbidden":httpStatus===404?"not_found":httpStatus===409?"conflict":"validation",httpStatus});
}
