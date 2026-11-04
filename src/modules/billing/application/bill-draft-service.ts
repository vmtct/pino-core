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
/** PAP-1424: read-only Issue preflight. PASS is not an Issue command or approval. */
export type BillIssueBlocker=
 "DRAFT_NOT_EDITABLE"|"DRAFT_EMPTY"|"CENTER_INACTIVE"|"PAYER_INACTIVE"|
 "DRAFT_TOTAL_INVALID"|"SUBSCRIPTION_UNAVAILABLE"|"AUTHORITY_STALE"|
 "PLAN_UNAVAILABLE"|"SUBSCRIPTION_ALREADY_BILLED"|"CUSTOM_PRICE_GUARD_PENDING";
export interface BillIssuePreflight {
 draftId:DraftId;centerId:CenterId;expectedVersion:number;
 subtotalMinor:number;billDiscountMinor:number;netAmountMinor:number;
 lineCount:number;preflightPass:boolean;blockers:BillIssueBlocker[];
}
interface IssueLineAuthority {
 student_profile_id:string;product_plan_id:string;
 student_status:string;path_status:string;enabled:number;currency:string;list_price_minor:number;
 guardian_ok:number;center_ok:number;already_billed:number;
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
export interface AddBillDraftLineInput {
 subscriptionId:CanonicalId<"subscription">;expectedVersion:number;
 unitPriceMinor:number;discountAmountMinor:number;descriptionSnapshot:string;
 actorUserId:ActorId;idempotencyKeyHash:string;requestFingerprint:string;
}
export interface EditBillDraftLineInput {
 expectedVersion:number;unitPriceMinor:number;discountAmountMinor:number;
 descriptionSnapshot:string;actorUserId:ActorId;
}
export interface RemoveBillDraftLineInput {expectedVersion:number;actorUserId:ActorId;}
interface LineReceiptRow {request_fingerprint:string;result_json:string;}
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
 /**
  * Read-only eligibility check for the future atomic Issue command.
  * Never writes Bill/Subscription/receipt or implicitly changes Draft prices.
  * A positive preflight is not Issue authorization or Staging acceptance.
  */
 async preflightIssue(id:DraftId,centerId:CenterId):Promise<BillIssuePreflight> {
   const draft=await this.getByCenter(id,centerId),blockers:BillIssueBlocker[]=[];
   const add=(reason:BillIssueBlocker):void=>{if(!blockers.includes(reason))blockers.push(reason);};
   if(draft.status!=="DRAFT")add("DRAFT_NOT_EDITABLE");
   if(draft.items.length===0)add("DRAFT_EMPTY");
   const now=this.clock().toISOString();
   const [center,parent]=await Promise.all([
     this.db.prepare("SELECT 1 ok FROM centers WHERE id=? AND status='active'")
       .bind(centerId).first<{ok:number}>(),
     this.db.prepare("SELECT 1 ok FROM parent_users WHERE id=? AND status='ACTIVE'")
       .bind(draft.payerParentUserId).first<{ok:number}>(),
   ]);
   if(!center)add("CENTER_INACTIVE");
   if(!parent)add("PAYER_INACTIVE");
   const subtotalMinor=draft.items.reduce((sum,line)=>
     sum+line.quantity*line.unitPriceMinor-line.discountAmountMinor,0);
   if(subtotalMinor<=0||draft.billDiscountMinor>=subtotalMinor)add("DRAFT_TOTAL_INVALID");
   const checked=await Promise.all(draft.items.map(async line=>{
     const authority=await this.db.prepare(
       "SELECT s.student_profile_id,s.product_plan_id,sp.status AS student_status,"+
       "pp.status AS path_status,p.enabled,p.currency,p.list_price_minor,"+
       "EXISTS(SELECT 1 FROM guardian_relationships g "+
       "WHERE g.parent_user_id=? AND g.student_id=s.student_profile_id "+
       "AND g.status='ACTIVE' AND g.effective_from<=? "+
       "AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive)) AS guardian_ok,"+
       "EXISTS(SELECT 1 FROM student_center_affiliations sca "+
       "WHERE sca.student_profile_id=s.student_profile_id AND sca.center_id=?) AS center_ok,"+
       "EXISTS(SELECT 1 FROM bill_items bi WHERE bi.subscription_id=s.id) AS already_billed "+
       "FROM subscriptions s JOIN student_profiles sp ON sp.id=s.student_profile_id "+
       "JOIN product_plans p ON p.id=s.product_plan_id "+
       "JOIN path_programs pp ON pp.id=s.path_program_id WHERE s.id=?"
     ).bind(draft.payerParentUserId,now,now,centerId,line.subscriptionId).first<IssueLineAuthority>();
     return {line,authority};
   }));
   for(const {line,authority} of checked){
     if(!authority||authority.student_profile_id!==line.studentProfileId||
       authority.product_plan_id!==line.productPlanId){
       add("SUBSCRIPTION_UNAVAILABLE");continue;
     }
     if(authority.student_status!=="ACTIVE"||authority.path_status!=="ACTIVE"||
       authority.guardian_ok!==1||authority.center_ok!==1)add("AUTHORITY_STALE");
     if(authority.enabled!==1||authority.currency!=="VND")add("PLAN_UNAVAILABLE");
     if(authority.already_billed===1)add("SUBSCRIPTION_ALREADY_BILLED");
     // Existing 0091 bill_item_sale_authority_guard requires list price.
     // Do not normalize an edited price or weaken the global Sale trigger.
     if(authority.list_price_minor!==line.unitPriceMinor)add("CUSTOM_PRICE_GUARD_PENDING");
   }
   return {draftId:id,centerId,expectedVersion:draft.version,
     subtotalMinor,billDiscountMinor:draft.billDiscountMinor,
     netAmountMinor:subtotalMinor-draft.billDiscountMinor,
     lineCount:draft.items.length,preflightPass:blockers.length===0,blockers};
 }
 async create(context:RequestContext,input:CreateBillDraftInput):Promise<BillDraftView> {
   validateReplay(input);
   const existing=await this.db.prepare("SELECT * FROM bill_drafts WHERE idempotency_key_hash=?")
      .bind(input.idempotencyKeyHash).first<DraftRow>();
   if(existing)return this.replay(existing,input);
   const due=localDateOrNull(input.dueOn),note=validNote(input.note),discount=money(input.billDiscountMinor);
   const [center,parent]=await Promise.all([
     this.db.prepare("SELECT id FROM centers WHERE id=? AND status='active'").bind(input.centerId).first(),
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

 /** Changes only mutable Draft lines. Never issues Bills or posts payments. */
 async addLine(context:RequestContext,draftId:DraftId,centerId:CenterId,input:AddBillDraftLineInput):Promise<BillDraftView> {
   validateReplay(input);
   const scope="billing.bill_draft.line.add";
   const priorReceipt=await this.db.prepare(
     "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?"
   ).bind(scope,input.idempotencyKeyHash).first<LineReceiptRow>();
   if(priorReceipt)return this.replayLine(priorReceipt,draftId,centerId,input.requestFingerprint);
   const draft=await this.getByCenter(draftId,centerId);
   if(draft.status!=="DRAFT"||draft.version!==input.expectedVersion)stale();
   const price=money(input.unitPriceMinor),discount=money(input.discountAmountMinor),
     description=validDescription(input.descriptionSnapshot);
   if(discount>price)fail(ErrorCode.BillingFinancialConflict,"Line discount exceeds price",409);
   const sub=await this.db.prepare(
     "SELECT s.student_profile_id,s.product_plan_id,p.enabled,p.currency,sp.status AS student_status "+
     "FROM subscriptions s JOIN product_plans p ON p.id=s.product_plan_id "+
     "JOIN student_profiles sp ON sp.id=s.student_profile_id WHERE s.id=?"
   ).bind(input.subscriptionId).first<{
     student_profile_id:string;product_plan_id:string;enabled:number;currency:string;student_status:string;
   }>();
   if(!sub||sub.enabled!==1||sub.currency!=="VND"||sub.student_status!=="ACTIVE")
     fail(ErrorCode.BillingProductPlanUnavailable,"Subscription or Product Plan is not eligible",409);
   const at=this.clock().toISOString(),lineId=createCanonicalId<"bill_draft_item">();
   const event=createAuditEvent(context,"billing.bill_draft_line_added","bill_draft",draftId,
     {centerId,subscriptionId:input.subscriptionId,lineId,unitPriceMinor:price,
       discountAmountMinor:discount,actorUserId:input.actorUserId},undefined,at);
   try{
     const results=await new D1AtomicWriter(this.db).commit([
       this.db.prepare("UPDATE bill_drafts SET updated_by_user_id=?,updated_at=?,version=version+1 "+
         "WHERE id=? AND center_id=? AND status='DRAFT' AND version=?")
         .bind(input.actorUserId,at,draftId,centerId,input.expectedVersion),
       this.db.prepare("INSERT INTO bill_draft_items(id,bill_draft_id,subscription_id,student_profile_id,"+
         "product_plan_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot,created_at,updated_at) "+
         "SELECT ?,?,?,?,?,1,?,?,?,?,? WHERE changes()=1")
         .bind(lineId,draftId,input.subscriptionId,sub.student_profile_id,sub.product_plan_id,price,discount,description,at,at),
       guardedLineAudit(this.db,event),
       this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,"+
         "request_fingerprint,subject_id,result_json,completed_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1")
         .bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,
           lineId,JSON.stringify({draftId,lineId}),at),
     ]);
     if(Number(results[0]?.meta.changes??0)!==1)stale();
     if(Number(results[1]?.meta.changes??0)!==1)
       fail(ErrorCode.BillingFinancialConflict,"Draft line was not written",409);
   }catch(error){
     const raced=await this.db.prepare(
       "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?"
     ).bind(scope,input.idempotencyKeyHash).first<LineReceiptRow>();
     if(raced)return this.replayLine(raced,draftId,centerId,input.requestFingerprint);
     mapDraftLineError(error);
   }
   return this.getByCenter(draftId,centerId);
 }
 async editLine(context:RequestContext,draftId:DraftId,centerId:CenterId,
   lineId:CanonicalId<"bill_draft_item">,input:EditBillDraftLineInput):Promise<BillDraftView> {
   await this.assertLineEditable(draftId,centerId,lineId,input.expectedVersion);
   const price=money(input.unitPriceMinor),discount=money(input.discountAmountMinor),
     description=validDescription(input.descriptionSnapshot);
   if(discount>price)fail(ErrorCode.BillingFinancialConflict,"Line discount exceeds price",409);
   const at=this.clock().toISOString();
   const event=createAuditEvent(context,"billing.bill_draft_line_updated","bill_draft",draftId,
     {centerId,lineId,unitPriceMinor:price,discountAmountMinor:discount,actorUserId:input.actorUserId},undefined,at);
   try{
     const results=await new D1AtomicWriter(this.db).commit([
       this.lineParentCAS(draftId,centerId,lineId,input.actorUserId,at,input.expectedVersion),
       this.db.prepare("UPDATE bill_draft_items SET unit_price_minor=?,discount_amount_minor=?,"+
         "description_snapshot=?,updated_at=? WHERE id=? AND bill_draft_id=? AND changes()=1")
         .bind(price,discount,description,at,lineId,draftId),
       guardedLineAudit(this.db,event),
     ]);
     if(Number(results[0]?.meta.changes??0)!==1)stale();
     if(Number(results[1]?.meta.changes??0)!==1)stale();
   }catch(error){mapDraftLineError(error);}
   return this.getByCenter(draftId,centerId);
 }
 async removeLine(context:RequestContext,draftId:DraftId,centerId:CenterId,
   lineId:CanonicalId<"bill_draft_item">,input:RemoveBillDraftLineInput):Promise<BillDraftView> {
   await this.assertLineEditable(draftId,centerId,lineId,input.expectedVersion);
   const at=this.clock().toISOString();
   const event=createAuditEvent(context,"billing.bill_draft_line_removed","bill_draft",draftId,
     {centerId,lineId,actorUserId:input.actorUserId},undefined,at);
   try{
     const results=await new D1AtomicWriter(this.db).commit([
       this.lineParentCAS(draftId,centerId,lineId,input.actorUserId,at,input.expectedVersion),
       this.db.prepare("DELETE FROM bill_draft_items WHERE id=? AND bill_draft_id=? AND changes()=1")
         .bind(lineId,draftId),
       guardedLineAudit(this.db,event),
     ]);
     if(Number(results[0]?.meta.changes??0)!==1)stale();
     if(Number(results[1]?.meta.changes??0)!==1)stale();
   }catch(error){mapDraftLineError(error);}
   return this.getByCenter(draftId,centerId);
 }
 private async assertLineEditable(draftId:DraftId,centerId:CenterId,
   lineId:CanonicalId<"bill_draft_item">,expectedVersion:number):Promise<void> {
   const draft=await this.getByCenter(draftId,centerId);
   if(draft.status!=="DRAFT"||draft.version!==expectedVersion)stale();
   if(!draft.items.some(item=>item.id===lineId))
     fail(ErrorCode.NotFound,"Draft line was not found",404);
 }
 private lineParentCAS(draftId:DraftId,centerId:CenterId,lineId:CanonicalId<"bill_draft_item">,
   actorId:ActorId,at:string,expectedVersion:number):D1PreparedStatement {
   return this.db.prepare("UPDATE bill_drafts SET updated_by_user_id=?,updated_at=?,version=version+1 "+
     "WHERE id=? AND center_id=? AND status='DRAFT' AND version=? AND EXISTS "+
     "(SELECT 1 FROM bill_draft_items WHERE id=? AND bill_draft_id=?)")
     .bind(actorId,at,draftId,centerId,expectedVersion,lineId,draftId);
 }
 private async replayLine(receipt:LineReceiptRow,draftId:DraftId,centerId:CenterId,
   fingerprint:string):Promise<BillDraftView> {
   if(receipt.request_fingerprint!==fingerprint)
     fail(ErrorCode.BillingReplayConflict,"Idempotency key reused with a different request",409);
   const result=JSON.parse(receipt.result_json) as {draftId:string;lineId:string};
   if(result.draftId!==draftId)
     fail(ErrorCode.BillingReplayConflict,"Idempotency key reused for another Draft",409);
   return this.getByCenter(draftId,centerId);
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
function validDescription(value:string):string {
 if(typeof value!=="string"||!value.trim()||value.trim().length>200)
   fail(ErrorCode.InvalidInput,"Bill Draft line description must be 1-200 chars",400);
 return value.trim();
}
function guardedLineAudit(db:D1Database,event:ReturnType<typeof createAuditEvent>):D1PreparedStatement {
 return db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,"+
   "subject_type,subject_id,outcome,environment,payload_json,schema_version) "+
   "SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1")
   .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,
     event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion);
}
function mapDraftLineError(error:unknown):never {
 const text=String(error);
 if(text.includes("BILL_DRAFT_ITEM_GUARDIAN_MISMATCH")||text.includes("BILL_DRAFT_ITEM_CENTER_MISMATCH"))
   fail(ErrorCode.BillingPayerStudentMismatch,"Parent–Student or Center authority changed",403);
 if(text.includes("BILL_DRAFT_ITEM_ALREADY_BILLED")||text.includes("UNIQUE"))
   fail(ErrorCode.BillingFinancialConflict,"Subscription is already on an effective Bill or Draft",409);
 if(text.includes("BILL_DRAFT_ITEM_NOT_EDITABLE")||text.includes("BILL_DRAFT_INVALID_UPDATE"))
   stale();
 throw error;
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
function validateReplay(v:{idempotencyKeyHash:string;requestFingerprint:string}):void {
 if(!/^[a-f0-9]{64}$/.test(v.idempotencyKeyHash)||!/^[a-f0-9]{64}$/.test(v.requestFingerprint))
   fail(ErrorCode.InvalidInput,"Idempotency proof must be SHA-256",400);
}
function stale():never {
 return fail(ErrorCode.BillingStaleVersion,"Bill Draft is stale or already issued",409);
}
function fail(code:BillingErrorCode,message:string,httpStatus:number):never{
 throw new DomainError({code,message,category:httpStatus===403?"forbidden":httpStatus===404?"not_found":httpStatus===409?"conflict":"validation",httpStatus});
}
