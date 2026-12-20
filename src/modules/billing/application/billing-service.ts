import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import type {
  Bill,BillId,BillItem,BillSummary,PaymentMethod,PaymentTransaction,
  PaymentTransactionId,PaymentTransactionKind,ProductPlan,ProductPlanBadge,SpecialtyBillItem,
  ProductPlanId,SaleResult,OpenStudioWalkinBillItem
} from "../domain/billing";

interface ProductPlanRow {
  id:string;cadence:number;term_weeks:number;list_price_minor:number;currency:string;
  seed_cadence?:number;seed_term_weeks?:number;display_name?:string|null;created_by_user_id?:string|null;updated_by_user_id?:string|null;
  enabled:number;badge:ProductPlanBadge;created_at:string;updated_at:string;version:number;
}
interface BillRow {
  id:string;payer_parent_user_id:string;currency:string;bill_discount_minor:number;
  due_on:string|null;campaign_reference:string|null;voided_at:string|null;
  created_at:string;updated_at:string;version:number;
}
interface BillItemRow {
  id:string;bill_id:string;product_plan_id:string;student_profile_id:string;subscription_id:string;
  quantity:number;unit_price_minor:number;discount_amount_minor:number;
  description_snapshot:string;created_at:string;
}
interface SpecialtyBillItemRow {
  id:string;bill_id:string;specialty_purchase_id:string;specialty_offer_id:string;student_profile_id:string;
  quantity:number;unit_price_minor:number;discount_amount_minor:number;description_snapshot:string;created_at:string;
}
interface OpenStudioWalkinBillItemRow {
 id:string;bill_id:string;parent_user_id:string;center_id:string;path_code:"AC"|"LPP"|"LPA"|"PH";
 child_name:string|null;quantity:1;unit_price_minor:190000;description_snapshot:string;created_at:string;
}
interface TransactionRow {
  id:string;bill_id:string;transaction_kind:PaymentTransactionKind;amount_minor:number;
  occurred_at:string;method:PaymentMethod;reference:string|null;note:string|null;
  status:"CONFIRMED"|"VOID";created_at:string;updated_at:string;version:number;
}
interface ReceiptRow {request_fingerprint:string;result_json:string}
interface SubscriptionContractRow {contractual_starts_on:string|null;weekly_session_commitment:number;term_weeks:number|null;center_id:string|null;path_program_id:string;student_profile_id:string;product_plan_id:string|null}
interface SaleAuditRow {payload_json:string}

export interface UpdateProductPlanInput {
  listPriceMinor:number;
  enabled:boolean;
  badge:ProductPlanBadge;
  expectedVersion:number;
  actorUserId:CanonicalId<"access_user">;
}
export interface CatalogProductPlanPatch {
  displayName?:string;
  cadence?:number;
  termWeeks?:number;
  listPriceMinor?:number;
  enabled?:boolean;
  badge?:ProductPlanBadge;
}
export interface CreateSaleInput {
  /** Explicit contract count. Omitted when no commercial evidence was supplied. */
  purchasedSessions?:number;
  /** PAP-1350: immutable owning Center, never inferred from current UI selection. */
  centerId:CanonicalId<"center">;
  payerParentUserId:CanonicalId<"parent_user">;
  studentProfileId:CanonicalId<"student_profile">;
  pathProgramId:CanonicalId<"path_program">;
  productPlanId:ProductPlanId;
  contractualStartsOn:string;
  contractualEndsOn?:string|null;
  deferActivation?:boolean;
  itemDiscountMinor?:number;
  billDiscountMinor?:number;
  dueOn?:string|null;
  campaignReference?:string|null;
  createdByUserId:CanonicalId<"access_user">;
  idempotencyKeyHash:string;
  requestFingerprint:string;
}
export interface CreateOpenStudioWalkinBillInput {
 payerParentUserId:CanonicalId<"parent_user">;
 centerId:CanonicalId<"center">;
 pathCode:"AC"|"LPP"|"LPA"|"PH";
 childName?:string|null;
 createdByUserId:CanonicalId<"access_user">;
 idempotencyKeyHash:string;
 requestFingerprint:string;
}
export interface RecordTransactionInput {
  transactionKind:PaymentTransactionKind;
  amountMinor:number;
  occurredAt:string;
  method:PaymentMethod;
  reference?:string|null;
  note?:string|null;
  createdByUserId:CanonicalId<"access_user">;
  idempotencyKeyHash:string;
  requestFingerprint:string;
}
export interface VoidTransactionInput {
  expectedVersion:number;
  reason:string;
  voidedByUserId:CanonicalId<"access_user">;
}
export interface VoidBillInput {
  expectedVersion:number;
  reason:string;
  voidedByUserId:CanonicalId<"access_user">;
}

export class BillingService {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async listProductPlans():Promise<ProductPlan[]> {
    const rows=await this.db.prepare("SELECT * FROM product_plans ORDER BY cadence,term_weeks,id").all<ProductPlanRow>();
    return rows.results.map(mapProductPlan);
  }
  async getProductPlan(id:ProductPlanId):Promise<ProductPlan|null> {
    const row=await this.db.prepare("SELECT * FROM product_plans WHERE id=?").bind(id).first<ProductPlanRow>();
    return row?mapProductPlan(row):null;
  }

  async updateProductPlan(context:RequestContext,id:ProductPlanId,input:UpdateProductPlanInput):Promise<ProductPlan> {
    const current=await this.requireProductPlan(id);
    if(current.version!==input.expectedVersion)stale();
    const price=money(input.listPriceMinor,"listPriceMinor"),badge=productPlanBadge(input.badge),at=this.clock().toISOString();
    try {
      const results=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE product_plans SET list_price_minor=?,enabled=?,badge=?,updated_at=?,version=version+1 WHERE id=? AND version=?")
          .bind(price,input.enabled?1:0,badge,at,id,input.expectedVersion),
        conditionalAudit(this.db,context,"billing.product_plan_updated","product_plan",id,{
          cadence:current.cadence,termWeeks:current.termWeeks,listPriceMinor:price,enabled:input.enabled,badge
        },at),
      ]);
      if(Number(results[0]?.meta.changes??0)!==1)stale();
    } catch(error){mapBillingError(error);}
    return this.requireProductPlan(id);
  }

  /** PAP-2364: transport must establish global Founder authority before invoking. */
  async updateProductPlanCatalog(context:RequestContext,id:ProductPlanId,expectedVersion:number,patch:CatalogProductPlanPatch):Promise<ProductPlan> {
    const actor=context.actor;
    if(actor?.actorType!=="user"||actor.support)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Canonical catalog actor required",category:"forbidden",httpStatus:403});
    const fields=Object.keys(patch);
    if(!fields.length||fields.some(key=>!["displayName","cadence","termWeeks","listPriceMinor","enabled","badge"].includes(key)))invalid("Invalid Product Plan patch");
    if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)invalid("Invalid expectedVersion");
    const current=await this.requireProductPlan(id);
    if(current.version!==expectedVersion)stale();
    const name=patch.displayName===undefined?current.displayName:requiredText(patch.displayName,"displayName",120);
    const cadence=patch.cadence===undefined?current.cadence:patch.cadence;
    const term=patch.termWeeks===undefined?current.termWeeks:patch.termWeeks;
    if(!Number.isInteger(cadence)||cadence<1||cadence>6)invalid("Invalid cadence");
    if(term!==12&&term!==24&&term!==48)invalid("Invalid termWeeks");
    const price=patch.listPriceMinor===undefined?current.listPriceMinor:money(patch.listPriceMinor,"listPriceMinor");
    const enabled=patch.enabled===undefined?current.enabled:patch.enabled;
    if(typeof enabled!=="boolean")invalid("Invalid enabled");
    const badge=patch.badge===undefined?current.badge:productPlanBadge(patch.badge);
    const at=this.clock().toISOString();
    const previous={displayName:current.displayName,cadence:current.cadence,termWeeks:current.termWeeks,listPriceMinor:current.listPriceMinor,enabled:current.enabled,badge:current.badge,version:current.version};
    const next={displayName:name,cadence,termWeeks:term,listPriceMinor:price,enabled,badge,version:expectedVersion+1};
    try {
      const results=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE product_plans SET display_name=?,cadence=?,term_weeks=?,list_price_minor=?,enabled=?,badge=?,updated_at=?,updated_by_user_id=?,version=version+1 WHERE id=? AND version=?")
          .bind(name,cadence,term,price,enabled?1:0,badge,at,actor.actorId,id,expectedVersion),
        conditionalAudit(this.db,context,"billing.product_plan_updated","product_plan",id,{previous,next},at),
      ]);
      if(Number(results[0]?.meta.changes??0)!==1)stale();
    } catch(error){mapBillingError(error);}
    return this.requireProductPlan(id);
  }

  async createSale(context:RequestContext,input:CreateSaleInput):Promise<SaleResult> {
    return this.createSaleInternal(context,input,"LEGACY_UNIT");
  }

  /** PAP-2794: candidate internal contract; no public route or request flag until
   * Core/Team compatibility and the numbered activation migration are admitted.
   * Exact legacy command receipts retain their original replay semantics. */
  async createContractualSale(context:RequestContext,input:CreateSaleInput):Promise<SaleResult> {
    return this.createSaleInternal(context,input,"CONTRACTUAL");
  }

  private async createSaleInternal(context:RequestContext,input:CreateSaleInput,mode:"LEGACY_UNIT"|"CONTRACTUAL"):Promise<SaleResult> {
    validateReplay(input);
    if(input.purchasedSessions!==undefined && (mode!=="CONTRACTUAL" ||
      !Number.isSafeInteger(input.purchasedSessions) || input.purchasedSessions<1))
      invalid("Purchased sessions require a positive contractual count");
    const replay=await this.replay("billing.sale.create",input.idempotencyKeyHash,input.requestFingerprint);
    if(replay)return this.saleResult(replay.billId,replay.subscriptionId);
    const plan=await this.requireProductPlan(input.productPlanId);
    if(!plan.enabled)unavailable("Product Plan is disabled");
    const starts=localDate(input.contractualStartsOn,"contractualStartsOn"),ends=input.contractualEndsOn===undefined?addCalendarWeeks(starts,plan.termWeeks):input.contractualEndsOn===null?null:localDate(input.contractualEndsOn,"contractualEndsOn"),activateImmediately=input.deferActivation!==true;
    if(ends!==null&&ends<starts)financial("Contractual end precedes contractual start");
    if(mode==="CONTRACTUAL"&&(!activateImmediately||ends===null))financial("Contractual Sale requires an explicit or derived end date and immediate independent activation");
    const itemDiscount=money(input.itemDiscountMinor??0,"itemDiscountMinor"),billDiscount=money(input.billDiscountMinor??0,"billDiscountMinor");
    if(itemDiscount>plan.listPriceMinor)financial("Item discount exceeds item price");
    if(billDiscount>plan.listPriceMinor-itemDiscount)financial("Bill discount exceeds item net amount");
    if(input.dueOn!=null)localDate(input.dueOn,"dueOn");
    await this.requireSaleAuthority(input.payerParentUserId,input.studentProfileId,input.pathProgramId);
    await this.requireSaleCenterProof(input.centerId,input.studentProfileId);
    const at=this.clock().toISOString(),billId=createCanonicalId<"bill">(),itemId=createCanonicalId<"bill_item">(),
      subscriptionId=createCanonicalId<"subscription">(),movementId=mode==="LEGACY_UNIT"?createCanonicalId<"service_unit_movement">():null;
    const campaign=optionalText(input.campaignReference,200),description=plan.cadence+" session/week · "+plan.termWeeks+" weeks";
    const commercialReference="bill:"+billId;
    const statements:D1PreparedStatement[]=[
      this.db.prepare("INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,due_on,campaign_reference,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,1)")
        .bind(billId,input.payerParentUserId,plan.currency,billDiscount,input.dueOn??null,campaign,at,at),
      this.db.prepare("INSERT INTO subscriptions(id,center_id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_starts_on,contractual_ends_on,weekly_session_commitment,commercial_reference,product_plan_id,term_weeks,activation_requires_placement,created_at,updated_at,version) VALUES(?,?,?,?,'DRAFT',?,?,?,?,?,?,?,?,?,?,1)")
        .bind(subscriptionId,input.centerId,input.studentProfileId,input.pathProgramId,starts,starts,ends,plan.cadence,commercialReference,plan.id,plan.termWeeks,activateImmediately?0:1,at,at),
      // Snapshot only within this new Sale batch, before activation. Never modify on replay.
      ...(input.purchasedSessions===undefined ? [] : [
        this.db.prepare("UPDATE subscriptions SET purchased_sessions=? WHERE id=? AND lifecycle='DRAFT'")
          .bind(input.purchasedSessions,subscriptionId)
      ]),
      ...(movementId?[this.db.prepare("INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,actor_user_id,created_at) VALUES(?,?,'PURCHASED',?,?,?)")
        .bind(movementId,subscriptionId,plan.purchasedUnits,input.createdByUserId,at)]:[]),
      // PAP-2364: recheck the exact catalog snapshot inside the same atomic sale batch.
      // NULL deliberately fails the existing sale authority trigger and NOT NULL constraint;
      // a fresh direct Sale has no Bill Draft pricing authorization.
      this.db.prepare("INSERT INTO bill_items(id,bill_id,product_plan_id,student_profile_id,subscription_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot,created_at) VALUES(?,?,?,?,?,1,CASE WHEN EXISTS (SELECT 1 FROM product_plans WHERE id=? AND version=? AND cadence=? AND term_weeks=? AND list_price_minor=? AND currency=? AND enabled=1) THEN ? ELSE NULL END,?,?,?)")
        .bind(itemId,billId,plan.id,input.studentProfileId,subscriptionId,plan.id,plan.version,plan.cadence,plan.termWeeks,plan.listPriceMinor,plan.currency,plan.listPriceMinor,itemDiscount,description,at),
      ...(activateImmediately&&mode==="LEGACY_UNIT"?[this.db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=version+1 WHERE id=? AND lifecycle='DRAFT'").bind(at,at,subscriptionId)]:[]),
      audit(this.db,context,"billing.sale_created","bill",billId,{
        centerId:input.centerId,payerParentUserId:input.payerParentUserId,studentProfileId:input.studentProfileId,
        pathProgramId:input.pathProgramId,productPlanId:plan.id,subscriptionId,
        listPriceMinor:plan.listPriceMinor,itemDiscountMinor:itemDiscount,billDiscountMinor:billDiscount,
        ...(input.purchasedSessions===undefined?{}:{purchasedSessions:input.purchasedSessions}),
        cadence:plan.cadence,termWeeks:plan.termWeeks,purchasedUnits:movementId?plan.purchasedUnits:null,
        contractualStartsOn:starts,contractualEndsOn:ends
      },at),
      audit(this.db,context,"membership.subscription_created","subscription",subscriptionId,{
        centerId:input.centerId,studentProfileId:input.studentProfileId,pathProgramId:input.pathProgramId,productPlanId:plan.id
      },at),
      ...(movementId?[audit(this.db,context,"membership.service_unit_purchased","service_unit_movement",movementId,{
        subscriptionId,quantity:plan.purchasedUnits,productPlanId:plan.id
      },at)]:[]),
      ...(activateImmediately&&mode==="LEGACY_UNIT"?[audit(this.db,context,"membership.subscription_activated","subscription",subscriptionId,{serviceStartsOn:starts},at)]:[]),
      receipt(this.db,"billing.sale.create",input.idempotencyKeyHash,input.requestFingerprint,billId,{
        billId,subscriptionId
      },at),
      // The no-unit activation guard sees the exact Bill Item, audit and receipt.
      ...(mode==="CONTRACTUAL"?[this.db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=version+1 WHERE id=? AND lifecycle='DRAFT'").bind(at,at,subscriptionId),audit(this.db,context,"membership.subscription_activated","subscription",subscriptionId,{serviceStartsOn:starts},at)]:[]),
    ];
    try {await new D1AtomicWriter(this.db).commit(statements);}
    catch(error){
      const raced=await this.replay("billing.sale.create",input.idempotencyKeyHash,input.requestFingerprint);
      if(raced)return this.saleResult(raced.billId,raced.subscriptionId);
      mapBillingError(error);
    }
    return this.saleResult(billId,subscriptionId);
  }
  /** PAP-1231: independent 190000 VND walk-in item; never creates Student,
   * Subscription, Pass, payment confirmation, or attendance. */
  async createOpenStudioWalkinBill(context:RequestContext,input:CreateOpenStudioWalkinBillInput):Promise<BillSummary> {
    validateReplay(input);
    const scope="billing.open_studio.walkin.create";
    const replay=await this.db.prepare(
      "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
      .bind(scope,input.idempotencyKeyHash).first<ReceiptRow>();
    if(replay){
      if(replay.request_fingerprint!==input.requestFingerprint)replayConflict();
      const billId=(JSON.parse(replay.result_json) as {billId:string}).billId;
      return this.billSummary(parseCanonicalId<"bill">(billId));
    }
    if(!["AC","LPP","LPA","PH"].includes(input.pathCode))invalid("Choose a valid Open Studio Path");
    const childName=optionalText(input.childName,120);
    const at=this.clock().toISOString();
    const proof=await this.db.prepare(
      "SELECT p.id FROM open_studio_parent_center_proofs p "+
      "JOIN parent_user_identity_view pu ON pu.id=p.parent_user_id AND pu.status='ACTIVE' "+
      "JOIN parent_contact_identifiers c ON c.id=p.verified_contact_id "+
      "WHERE p.parent_user_id=? AND p.center_id=? AND p.revoked_at IS NULL "+
      "AND p.verified_at<=? AND c.retired_at IS NULL AND c.verified_at IS NOT NULL "+
      "ORDER BY p.verified_at DESC LIMIT 1")
      .bind(input.payerParentUserId,input.centerId,at).first<{id:string}>();
    if(!proof)authority("Parent has no valid Center-specific on-site verification");
    const billId=createCanonicalId<"bill">(),itemId=createCanonicalId<"open_studio_walkin_bill_item">();
    const statements:D1PreparedStatement[]=[
      this.db.prepare("INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,created_at,updated_at) VALUES(?,?,'VND',0,?,?)")
        .bind(billId,input.payerParentUserId,at,at),
      this.db.prepare("INSERT INTO open_studio_walkin_bill_items "+
        "(id,bill_id,center_id,parent_user_id,parent_center_proof_id,path_code,child_name,created_by_user_id,created_at) "+
        "VALUES(?,?,?,?,?,?,?,?,?)")
        .bind(itemId,billId,input.centerId,input.payerParentUserId,proof.id,input.pathCode,childName,input.createdByUserId,at),
      audit(this.db,context,"billing.open_studio_walkin_bill_created","bill",billId,{
        centerId:input.centerId,parentUserId:input.payerParentUserId,pathCode:input.pathCode,
        childName,amountMinor:190000,currency:"VND",paymentState:"OPEN"
      },at),
      receipt(this.db,scope,input.idempotencyKeyHash,input.requestFingerprint,billId,{billId},at)
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}
    catch(error){
      const raced=await this.db.prepare(
        "SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?")
        .bind(scope,input.idempotencyKeyHash).first<ReceiptRow>();
      if(raced){
        if(raced.request_fingerprint!==input.requestFingerprint)replayConflict();
        return this.billSummary(parseCanonicalId<"bill">((JSON.parse(raced.result_json) as {billId:string}).billId));
      }
      mapBillingError(error);
    }
    return this.billSummary(billId);
  }
  async billSummary(id:BillId,asOfLocalDate=this.clock().toISOString().slice(0,10)):Promise<BillSummary> {
    localDate(asOfLocalDate,"asOfLocalDate");
    const row=await this.db.prepare("SELECT * FROM bills WHERE id=?").bind(id).first<BillRow>();
    if(!row)notFound("Bill");
    const items=(await this.db.prepare("SELECT * FROM bill_items WHERE bill_id=? ORDER BY created_at,id").bind(id).all<BillItemRow>()).results.map(mapBillItem);
    const specialtyItems=(await this.db.prepare("SELECT * FROM specialty_bill_items WHERE bill_id=? ORDER BY created_at,id").bind(id).all<SpecialtyBillItemRow>()).results.map(mapSpecialtyBillItem);
    const walkinItems=(await this.db.prepare("SELECT * FROM open_studio_walkin_bill_items WHERE bill_id=? ORDER BY created_at,id")
      .bind(id).all<OpenStudioWalkinBillItemRow>()).results.map(mapOpenStudioWalkinBillItem);
    const transactions=(await this.db.prepare("SELECT * FROM payment_transactions WHERE bill_id=? ORDER BY occurred_at,id").bind(id).all<TransactionRow>()).results.map(mapTransaction);
    const bill=mapBill(row),allItems=[...items,...specialtyItems,...walkinItems],grossAmountMinor=allItems.reduce((sum,item)=>sum+item.quantity*item.unitPriceMinor,0);
    const itemDiscountMinor=allItems.reduce((sum,item)=>sum+item.discountAmountMinor,0);
    const netAmountMinor=grossAmountMinor-itemDiscountMinor-bill.billDiscountMinor;
    if(netAmountMinor<0)financial("Bill discount exceeds item net amount");
    const collectedAmountMinor=transactions.filter(item=>item.status==="CONFIRMED").reduce((sum,item)=>sum+(item.transactionKind==="PAYMENT"?item.amountMinor:-item.amountMinor),0);
    if(collectedAmountMinor<0||collectedAmountMinor>netAmountMinor)financial("Confirmed payment history is financially inconsistent");
    const balanceMinor=netAmountMinor-collectedAmountMinor;
    const paymentState=bill.voidedAt?"VOID":collectedAmountMinor===0?"OPEN":balanceMinor===0?"PAID":"PARTIALLY_PAID";
    return {bill,items,specialtyItems,walkinItems,transactions,grossAmountMinor,itemDiscountMinor,netAmountMinor,collectedAmountMinor,balanceMinor,
      paymentState,isOverdue:!bill.voidedAt&&balanceMinor>0&&bill.dueOn!==null&&bill.dueOn<asOfLocalDate};
  }

  async recordTransaction(context:RequestContext,billId:BillId,input:RecordTransactionInput):Promise<PaymentTransaction> {
    validateReplay(input);
    const scope="billing.transaction.record",replay=await this.replayTransaction(scope,input.idempotencyKeyHash,input.requestFingerprint);
    if(replay)return this.requireTransaction(replay);
    const summary=await this.billSummary(billId),amount=positiveMoney(input.amountMinor,"amountMinor");
    if(summary.bill.voidedAt)financial("Cannot transact against a void Bill");
    const kind=transactionKind(input.transactionKind),method=paymentMethod(input.method);
    if(kind==="PAYMENT"&&amount>summary.balanceMinor)financial("Payment exceeds outstanding balance");
    if(kind==="REFUND"&&amount>summary.collectedAmountMinor)financial("Refund exceeds collected amount");
    if(Number.isNaN(Date.parse(input.occurredAt)))invalid("occurredAt must be an ISO timestamp");
    const at=this.clock().toISOString(),id=createCanonicalId<"payment_transaction">();
    try {
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO payment_transactions(id,bill_id,transaction_kind,amount_minor,occurred_at,method,reference,note,status,created_by_user_id,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,'CONFIRMED',?,?,?,1)")
          .bind(id,billId,kind,amount,input.occurredAt,method,optionalText(input.reference,200),optionalText(input.note,500),input.createdByUserId,at,at),
        audit(this.db,context,kind==="PAYMENT"?"billing.payment_recorded":"billing.refund_recorded","payment_transaction",id,{
          billId,amountMinor:amount,method,occurredAt:input.occurredAt
        },at),
        receipt(this.db,scope,input.idempotencyKeyHash,input.requestFingerprint,id,{paymentTransactionId:id},at),
      ]);
    } catch(error){
      const raced=await this.replayTransaction(scope,input.idempotencyKeyHash,input.requestFingerprint);
      if(raced)return this.requireTransaction(raced);
      mapBillingError(error);
    }
    return this.requireTransaction(id);
  }

  async voidTransaction(context:RequestContext,id:PaymentTransactionId,input:VoidTransactionInput):Promise<PaymentTransaction> {
    const current=await this.requireTransaction(id);
    if(current.status!=="CONFIRMED"||current.version!==input.expectedVersion)stale();
    const reason=requiredText(input.reason,"reason",500),at=this.clock().toISOString();
    try {
      const results=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE payment_transactions SET status='VOID',voided_by_user_id=?,voided_at=?,void_reason=?,updated_at=?,version=version+1 WHERE id=? AND status='CONFIRMED' AND version=?")
          .bind(input.voidedByUserId,at,reason,at,id,input.expectedVersion),
        conditionalAudit(this.db,context,"billing.transaction_voided","payment_transaction",id,{billId:current.billId,reason},at),
      ]);
      if(Number(results[0]?.meta.changes??0)!==1)stale();
    } catch(error){mapBillingError(error);}
    return this.requireTransaction(id);
  }

  async voidBill(context:RequestContext,id:BillId,input:VoidBillInput):Promise<BillSummary> {
    const summary=await this.billSummary(id);
    if(summary.bill.voidedAt||summary.bill.version!==input.expectedVersion)stale();
    if(summary.transactions.some(item=>item.status==="CONFIRMED"))financial("Bill with confirmed financial transactions cannot be voided");
    const reason=requiredText(input.reason,"reason",500),at=this.clock().toISOString();
    try {
      const results=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE bills SET voided_by_user_id=?,voided_at=?,void_reason=?,updated_at=?,version=version+1 WHERE id=? AND voided_at IS NULL AND version=?")
          .bind(input.voidedByUserId,at,reason,at,id,input.expectedVersion),
        conditionalAudit(this.db,context,"billing.bill_voided","bill",id,{reason},at),
      ]);
      if(Number(results[0]?.meta.changes??0)!==1)stale();
    } catch(error){mapBillingError(error);}
    return this.billSummary(id);
  }

  private async requireProductPlan(id:ProductPlanId):Promise<ProductPlan> {
    const value=await this.getProductPlan(id);if(!value)notFound("Product Plan");return value;
  }
  private async requireTransaction(id:PaymentTransactionId):Promise<PaymentTransaction> {
    const row=await this.db.prepare("SELECT * FROM payment_transactions WHERE id=?").bind(id).first<TransactionRow>();
    if(!row)notFound("Payment transaction");
    return mapTransaction(row);
  }

  /** PAP-1868 / PAP-1350 — Center-attested Sale picker. No contacts or global Parent search. */
  async eligibleSalePayers(
    centerId:CanonicalId<"center">,studentId:CanonicalId<"student_profile">,
  ):Promise<Array<{id:CanonicalId<"parent_user">;displayName:string}>> {
    await this.requireSaleCenterProof(centerId,studentId);
    const active=await this.db.prepare("SELECT 1 ok FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'")
      .bind(studentId).first<{ok:number}>();
    if(!active)throw new DomainError({code:ErrorCode.NotFound,message:"Active Student not found in selected Center",
      category:"not_found",httpStatus:404});
    const at=this.clock().toISOString();
    const rows=(await this.db.prepare(`SELECT DISTINCT p.id,p.display_name
      FROM guardian_relationships g
      JOIN parent_user_identity_view p ON p.id=g.parent_user_id AND p.status='ACTIVE'
      JOIN student_center_affiliations a ON a.student_profile_id=g.student_id AND a.center_id=?
      JOIN centers c ON c.id=a.center_id AND c.status='active'
      WHERE g.student_id=? AND g.status='ACTIVE' AND g.effective_from<=?
        AND (g.effective_until_exclusive IS NULL OR ?<g.effective_until_exclusive)
      ORDER BY p.display_name COLLATE NOCASE,p.id LIMIT 40`)
      .bind(centerId,studentId,at,at).all<{id:string;display_name:string|null}>()).results;
    return rows.map(row=>({id:parseCanonicalId<"parent_user">(row.id),
      displayName:row.display_name?.trim()||"—"}));
  }

  /** PAP-1350 / PAP-1100: verify durable Center+Student provenance without Enrollment. */
  private async requireSaleCenterProof(centerId:CanonicalId<"center">,studentId:CanonicalId<"student_profile">):Promise<void> {
    const row=await this.db.prepare("SELECT 1 ok FROM centers c JOIN student_center_affiliations a ON a.center_id=c.id WHERE c.id=? AND c.status='active' AND a.student_profile_id=? LIMIT 1")
      .bind(centerId,studentId).first<{ok:number}>();
    if(!row)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"PAP1350_SUBSCRIPTION_SALE_CENTER_STUDENT_PROOF_REQUIRED",category:"forbidden",httpStatus:403});
  }

  private async requireSaleAuthority(
    parentId:CanonicalId<"parent_user">,
    studentId:CanonicalId<"student_profile">,
    pathId:CanonicalId<"path_program">,
  ):Promise<void> {
    const parent=await this.db.prepare("SELECT id FROM parent_user_identity_view WHERE id=? AND status='ACTIVE'").bind(parentId).first();
    if(!parent)authority("Payer Parent is not active");
    const student=await this.db.prepare("SELECT id FROM student_profile_identity_view WHERE id=? AND status='ACTIVE'").bind(studentId).first();
    if(!student)authority("Student is not active");
    const path=await this.db.prepare("SELECT id FROM path_programs WHERE id=? AND status='ACTIVE'").bind(pathId).first();
    if(!path)unavailable("Path Program is not active");
    const at=this.clock().toISOString();
    const guardian=await this.db.prepare("SELECT id FROM guardian_relationships WHERE parent_user_id=? AND student_id=? AND status='ACTIVE' AND effective_from<=? AND (effective_until_exclusive IS NULL OR ?<effective_until_exclusive) LIMIT 1")
      .bind(parentId,studentId,at,at).first();
    if(!guardian)authority("Payer Parent has no active Guardian relationship to Student");
  }

  private async replay(scope:string,key:string,fingerprint:string):Promise<{billId:BillId;subscriptionId:CanonicalId<"subscription">}|null> {
    const row=await this.db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(scope,key).first<ReceiptRow>();
    if(!row)return null;
    if(row.request_fingerprint!==fingerprint)replayConflict();
    const result=JSON.parse(row.result_json) as {billId:string;subscriptionId:string};
    return {billId:parseCanonicalId<"bill">(result.billId),subscriptionId:parseCanonicalId<"subscription">(result.subscriptionId)};
  }

  private async replayTransaction(scope:string,key:string,fingerprint:string):Promise<PaymentTransactionId|null> {
    const row=await this.db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?").bind(scope,key).first<ReceiptRow>();
    if(!row)return null;
    if(row.request_fingerprint!==fingerprint)replayConflict();
    const result=JSON.parse(row.result_json) as {paymentTransactionId:string};
    return parseCanonicalId<"payment_transaction">(result.paymentTransactionId);
  }

  private async saleResult(billId:BillId,subscriptionId:CanonicalId<"subscription">):Promise<SaleResult> {
    const bill=await this.billSummary(billId),items=bill.items.filter(row=>row.subscriptionId===subscriptionId);
    if(items.length!==1)financial("Exact Bill Item is missing or ambiguous for Subscription");
    const item=items[0]!,plan=await this.requireProductPlan(item.productPlanId);
    const contract=await this.db.prepare("SELECT contractual_starts_on,weekly_session_commitment,term_weeks,center_id,path_program_id,student_profile_id,product_plan_id FROM subscriptions WHERE id=?").bind(subscriptionId).first<SubscriptionContractRow>();
    if(!contract?.contractual_starts_on||contract.student_profile_id!==item.studentProfileId||contract.product_plan_id!==item.productPlanId)financial("Subscription contract snapshot is missing or inconsistent");
    // PAP-2794: immutable original Sale audit is the replay authority.
    // A later contract end-date edit, plan edit or absence of a unit ledger
    // must not change original commercial terms. Current Bill ledger stays live.
    const rows=(await this.db.prepare("SELECT payload_json FROM audit_events WHERE subject_type='bill' AND subject_id=? AND action='billing.sale_created' AND outcome='succeeded' LIMIT 2").bind(billId).all<SaleAuditRow>()).results;
    if(rows.length!==1)financial("Original Sale audit is missing or ambiguous");
    let value:unknown;
    try{value=JSON.parse(rows[0]!.payload_json) as unknown;}catch{financial("Original Sale audit is invalid");}
    if(typeof value!=="object"||value===null||Array.isArray(value))financial("Original Sale audit is invalid");
    const snapshot=value as Record<string,unknown>;
    const cadence=snapshot.cadence,termWeeks=snapshot.termWeeks,starts=snapshot.contractualStartsOn,ends=snapshot.contractualEndsOn,purchasedUnits=snapshot.purchasedUnits;
    if(snapshot.subscriptionId!==subscriptionId||snapshot.productPlanId!==item.productPlanId||snapshot.studentProfileId!==item.studentProfileId||snapshot.payerParentUserId!==bill.bill.payerParentUserId||snapshot.pathProgramId!==contract.path_program_id||
      (contract.center_id!==null&&snapshot.centerId!==contract.center_id)||snapshot.listPriceMinor!==item.unitPriceMinor||snapshot.itemDiscountMinor!==item.discountAmountMinor||snapshot.billDiscountMinor!==bill.bill.billDiscountMinor||
      typeof cadence!=="number"||!Number.isSafeInteger(cadence)||cadence<1||cadence!==contract.weekly_session_commitment||
      (termWeeks!==12&&termWeeks!==24&&termWeeks!==48)||termWeeks!==contract.term_weeks||
      typeof starts!=="string"||starts!==contract.contractual_starts_on||
      (ends!==null&&(typeof ends!=="string"||!validStoredLocalDate(ends)||ends<starts))||
      (purchasedUnits!==null&&(typeof purchasedUnits!=="number"||!Number.isSafeInteger(purchasedUnits)||purchasedUnits<=0)))financial("Original Sale audit does not match durable commercial history");
    // productPlan is the current catalog reference only; saleContract and
    // the immutable Bill Item carry the original economics and terms.
    return {productPlan:plan,bill,billItem:item,subscriptionId,contractualStartsOn:starts,
      contractualEndsOn:ends,purchasedUnits,saleContract:{cadence,termWeeks,plannedSessions:cadence*termWeeks,contractualStartsOn:starts,contractualEndsOn:ends}};
  }
}

function mapProductPlan(row:ProductPlanRow):ProductPlan {
  return {id:parseCanonicalId<"product_plan">(row.id),cadence:row.cadence,termWeeks:row.term_weeks as 12|24|48,
    displayName:row.display_name??((row.seed_cadence??row.cadence)+" bu\u1ed5i/tu\u1ea7n \u00b7 "+(row.seed_term_weeks??row.term_weeks)+" tu\u1ea7n"),
    createdByUserId:row.created_by_user_id?parseCanonicalId<"access_user">(row.created_by_user_id):null,
    updatedByUserId:row.updated_by_user_id?parseCanonicalId<"access_user">(row.updated_by_user_id):null,
    purchasedUnits:row.cadence*row.term_weeks,listPriceMinor:row.list_price_minor,currency:row.currency,
    enabled:row.enabled===1,badge:row.badge,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};
}
function mapBill(row:BillRow):Bill {
  return {id:parseCanonicalId<"bill">(row.id),payerParentUserId:parseCanonicalId<"parent_user">(row.payer_parent_user_id),
    currency:row.currency,billDiscountMinor:row.bill_discount_minor,dueOn:row.due_on,campaignReference:row.campaign_reference,
    voidedAt:row.voided_at,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};
}
function mapBillItem(row:BillItemRow):BillItem {
  return {id:parseCanonicalId<"bill_item">(row.id),billId:parseCanonicalId<"bill">(row.bill_id),
    productPlanId:parseCanonicalId<"product_plan">(row.product_plan_id),studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),
    subscriptionId:parseCanonicalId<"subscription">(row.subscription_id),quantity:row.quantity,unitPriceMinor:row.unit_price_minor,
    discountAmountMinor:row.discount_amount_minor,descriptionSnapshot:row.description_snapshot,createdAt:row.created_at};
}
function mapSpecialtyBillItem(row:SpecialtyBillItemRow):SpecialtyBillItem {
  return {id:parseCanonicalId<"specialty_bill_item">(row.id),billId:parseCanonicalId<"bill">(row.bill_id),
    specialtyPurchaseId:parseCanonicalId<"specialty_purchase">(row.specialty_purchase_id),
    specialtyOfferId:parseCanonicalId<"specialty_offer">(row.specialty_offer_id),
    studentProfileId:parseCanonicalId<"student_profile">(row.student_profile_id),quantity:row.quantity,
    unitPriceMinor:row.unit_price_minor,discountAmountMinor:row.discount_amount_minor,
    descriptionSnapshot:row.description_snapshot,createdAt:row.created_at};
}
function mapOpenStudioWalkinBillItem(row:OpenStudioWalkinBillItemRow):OpenStudioWalkinBillItem {
 return {id:parseCanonicalId<"open_studio_walkin_bill_item">(row.id),billId:parseCanonicalId<"bill">(row.bill_id),
  parentUserId:parseCanonicalId<"parent_user">(row.parent_user_id),centerId:parseCanonicalId<"center">(row.center_id),
  pathCode:row.path_code,childName:row.child_name,quantity:row.quantity,
  unitPriceMinor:row.unit_price_minor,discountAmountMinor:0,descriptionSnapshot:row.description_snapshot,createdAt:row.created_at};
}
function mapTransaction(row:TransactionRow):PaymentTransaction {
  return {id:parseCanonicalId<"payment_transaction">(row.id),billId:parseCanonicalId<"bill">(row.bill_id),
    transactionKind:row.transaction_kind,amountMinor:row.amount_minor,occurredAt:row.occurred_at,method:row.method,
    reference:row.reference,note:row.note,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};
}

function audit(db:D1Database,context:RequestContext,action:string,type:string,id:CanonicalId,payload:Record<string,unknown>,at:string) {
  return new AuditRepository(db).prepareAppend(createAuditEvent(context,action,type,id,payload,undefined,at));
}
function conditionalAudit(db:D1Database,context:RequestContext,action:string,type:string,id:CanonicalId,payload:Record<string,unknown>,at:string) {
  const event=createAuditEvent(context,action,type,id,payload,undefined,at);
  return db.prepare("INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1")
    .bind(event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion);
}
function receipt(db:D1Database,scope:string,key:string,fingerprint:string,subjectId:CanonicalId,result:Record<string,unknown>,at:string) {
  return db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)")
    .bind(createCanonicalId<"command_receipt">(),scope,key,fingerprint,subjectId,JSON.stringify(result),at);
}
function validateReplay(input:{idempotencyKeyHash:string;requestFingerprint:string}) {
  if(!/^[0-9a-f]{64}$/.test(input.idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(input.requestFingerprint))
    invalid("Idempotency values must be lowercase SHA-256 hashes");
}
function localDate(value:string,field:string):string {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))invalid(field+" must be an ISO local date");
  const date=new Date(value+"T00:00:00.000Z");
  if(Number.isNaN(date.valueOf())||date.toISOString().slice(0,10)!==value)invalid(field+" must be an ISO local date");
  return value;
}
function validStoredLocalDate(value:string):boolean {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+"T00:00:00.000Z");
  return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;
}
function addCalendarWeeks(value:string,weeks:number):string {
  const date=new Date(value+"T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate()+weeks*7);
  return date.toISOString().slice(0,10);
}
function money(value:number,field:string):number {
  if(!Number.isSafeInteger(value)||value<0)invalid(field+" must be a non-negative integer amount");
  return value;
}
function positiveMoney(value:number,field:string):number {
  const result=money(value,field);if(result===0)invalid(field+" must be greater than zero");return result;
}
function productPlanBadge(value:unknown):ProductPlanBadge {
  if(value!=="ENTRY"&&value!=="HERO"&&value!=="STANDARD")invalid("Product Plan badge is invalid");return value;
}
function transactionKind(value:unknown):PaymentTransactionKind {
  if(value!=="PAYMENT"&&value!=="REFUND")invalid("Payment transaction kind is invalid");return value;
}
function paymentMethod(value:unknown):PaymentMethod {
  if(value!=="CASH"&&value!=="BANK_TRANSFER"&&value!=="CARD"&&value!=="OTHER")invalid("Payment method is invalid");return value;
}
function optionalText(value:string|null|undefined,max:number):string|null {
  if(value==null)return null;return requiredText(value,"text",max);
}
function requiredText(value:string,field:string,max:number):string {
  const text=value.trim();if(!text||text.length>max)invalid(field+" is invalid");return text;
}
function invalid(message:string):never {
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function notFound(subject:string):never {
  throw new DomainError({code:ErrorCode.NotFound,message:subject+" was not found",category:"not_found",httpStatus:404});
}
function unavailable(message:string):never {
  throw new DomainError({code:ErrorCode.BillingProductPlanUnavailable,message,category:"conflict",httpStatus:409});
}
function authority(message:string):never {
  throw new DomainError({code:ErrorCode.BillingPayerStudentMismatch,message,category:"forbidden",httpStatus:403});
}
function financial(message:string):never {
  throw new DomainError({code:ErrorCode.BillingFinancialConflict,message,category:"conflict",httpStatus:409});
}
function stale():never {
  throw new DomainError({code:ErrorCode.BillingStaleVersion,message:"Billing record version is stale",category:"conflict",httpStatus:409});
}
function replayConflict():never {
  throw new DomainError({code:ErrorCode.BillingReplayConflict,message:"Idempotency key was reused with a different request",category:"conflict",httpStatus:409});
}
function mapBillingError(error:unknown):never {
  const text=String(error);
  if(text.includes("SUBSCRIPTION_SALE_CENTER_STUDENT_PROOF_REQUIRED")||text.includes("SUBSCRIPTION_CENTER_INVALID"))
    throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"PAP1350_SUBSCRIPTION_CENTER_PROOF_STALE",category:"forbidden",httpStatus:403});
  if(text.includes("MEMBERSHIP_SERVICE_UNIT_WRITES_RETIRED"))financial("Legacy Service Unit writes are retired");
  if(text.includes("MEMBERSHIP_SUBSCRIPTION_ACTIVATION_PROOF_REQUIRED")||text.includes("MEMBERSHIP_SUBSCRIPTION_PURCHASE_REQUIRED"))financial("Contractual Sale activation proof was not admitted");
  if(text.includes("BILLING_SALE_PLAN_STALE"))unavailable("Product Plan changed before sale commit");
  if(text.includes("BILLING_SALE_AUTHORITY_STALE"))authority("Sale authority changed before commit");
  if(text.includes("BILLING_BILL_HAS_CONFIRMED_TRANSACTIONS"))financial("Bill with confirmed financial transactions cannot be voided");
  if(text.includes("BILLING_PRODUCT_PLAN_IDENTITY")||text.includes("BILLING_PRODUCT_PLAN_HISTORY"))financial("Product Plan identity is immutable");
  if(text.includes("BILLING_SUBSCRIPTION_PLAN_SNAPSHOT")||text.includes("BILLING_SUBSCRIPTION_CONTRACT"))financial("Subscription Product Plan contract snapshot is immutable or invalid");
  if(text.includes("BILLING_BILL")||text.includes("BILLING_PAYMENT_TRANSACTION")||text.includes("BILLING_BILL_ITEM"))financial("Billing history is immutable");
  if(text.includes("BILLING_PAYMENT_EXCEEDS_BALANCE")||text.includes("BILLING_REFUND_EXCEEDS_COLLECTED")||text.includes("BILLING_VOID_BREAKS_FINANCIAL_BALANCE")||text.includes("BILLING_TRANSACTION_ON_VOID_BILL"))financial("Billing transaction would violate financial consistency");
  if(text.includes("idx_product_plans_entry_badge")||text.includes("idx_product_plans_hero_badge"))financial("ENTRY or HERO badge is already assigned");
  if(text.includes("UNIQUE"))financial("Billing fact already exists");
  throw error;
}
