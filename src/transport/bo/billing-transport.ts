import {importHistoricalBill} from "../../modules/billing/application/historical-bill-import";
import {readSubscriptionUnitWriteMode} from "../../modules/membership/application/subscription-unit-runtime-mode";
import type {RequestContext} from "../../app/request-context";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {BillingService} from "../../modules/billing/application/billing-service";
import {BillDraftService} from "../../modules/billing/application/bill-draft-service";
import {BillIssueService} from "../../modules/billing/application/bill-issue-service";
import {independentSaleBillCenter} from "../../modules/billing/application/independent-sale-bill-center";
import {IssuedBillTableReadService,issuedBillTablePage} from "../../modules/billing/application/issued-bill-table-read-service";
import {subscriptionBillRelation} from "../../modules/billing/application/subscription-bill-relation";
import {BillTableReadService,billTablePage,matchBillLinkedRecord} from "../../modules/billing/application/bill-table-read-service";
import type {PaymentMethod,PaymentTransactionKind} from "../../modules/billing/domain/billing";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import {commandReplayEvidence} from "../command-replay-evidence";
import type {BoAccessRequest} from "./bo-transport";

export interface BillingDispatchResult {status:number;body:{data:unknown}}

export async function dispatchBillingTransport(
  env:Env,
  context:RequestContext,
  access:AccessService,
  principal:AccessPrincipal,
  request:BoAccessRequest,
):Promise<BillingDispatchResult|null> {
  const method=request.method.toUpperCase(),path=request.path.replace(/^\/+|\/+$/g,"");
  if(!path.startsWith("billing/"))return null;
  await access.authorizeSurfaceEntry(principal,"BO");
  const body=objectBody(request.body),service=new BillingService(env.DB);
  if(method==="POST"&&path==="billing/historical-bills"){
    const replay=await commandReplayEvidence({method,path,idempotencyKey:request.idempotencyKey,body});
    const result=await importHistoricalBill(env.DB,context,access,principal,request.resource?.centerId,body,replay);
    return result.replayed?ok(result):created(result);
  }

  const subscriptionBills=/^billing\/subscription-bills\/center\/([0-9a-f-]{36})\/subscription\/([0-9a-f-]{36})$/.exec(path);
  if(method==="GET"&&subscriptionBills){
    const centerId=id<"center">(subscriptionBills[1]!),subscriptionId=id<"subscription">(subscriptionBills[2]!);
    if(request.resource?.centerId&&request.resource.centerId!==centerId)invalid("Bill relation Center mismatch");
    await access.authorizeSurface(principal,"BO",{centerId});
    await access.authorize(principal,"billing.view",{centerId});
    await access.authorize(principal,"membership.subscription.view",{centerId});
    return ok(await subscriptionBillRelation(env.DB,centerId,subscriptionId));
  }
  const issuedTable=/^billing\/issued-bill-table\/center\/([0-9a-f-]{36})(?:\/bill\/([0-9a-f-]{36}))?(?:\?.*)?$/.exec(path);
  if(method==="GET"&&issuedTable){
    const centerId=id<"center">(issuedTable[1]!);
    if(request.resource?.centerId&&request.resource.centerId!==centerId)invalid("Bill Table Center mismatch");
    await access.authorizeSurface(principal,"BO",{centerId});
    await access.authorize(principal,"billing.view",{centerId});
    const canReadIdentity=async(permission:string)=>{
      try{await access.authorize(principal,permission,{centerId});return true;}
      catch(error){if(error instanceof DomainError&&error.httpStatus===403)return false;throw error;}
    };
    const [parent,student]=await Promise.all([canReadIdentity("identity.parent_directory.view"),canReadIdentity("student.profile.view")]);
    const projection=new IssuedBillTableReadService(env.DB);
    if(issuedTable[2]){if(path.includes("?"))invalid("Unexpected exact Bill query");const row=await projection.exact(centerId,id<"bill">(issuedTable[2]),{parent,student});if(!row)notFound();return ok(row);}
    return ok(await projection.page(centerId,issuedBillTablePage(path),{parent,student}));
  }
  const table=/^billing\/bill-table\/center\/([0-9a-f-]{36})(?:\?.*)?$/.exec(path);
  if(method==="GET"&&table){
    const centerId=id<"center">(table[1]!);
    if(request.resource?.centerId&&request.resource.centerId!==centerId)invalid("Bill Table Center mismatch");
    await access.authorize(principal,"billing.view",{centerId});
    return ok(await new BillTableReadService(env.DB).page(centerId,billTablePage(path)));
  }
  if(method==="GET"&&path==="billing/product-plans"){
    await access.authorizeFeatureEntry(principal,"billing.view");
    return ok(await service.listProductPlans());
  }
  // PAP-1868 / PAP-1350: narrow source-backed Parent chooser, not broad identity search.
  if(method==="GET"&&path.split("?")[0]==="billing/sales/eligible-payers"){
    // PAP-1868: actual Core BO GET forwards query in request.path, not request.body.
    const query=new URLSearchParams(path.includes("?")?path.slice(path.indexOf("?")+1):"");
    const allowed=["centerId","studentProfileId"];
    if([...query.keys()].some(key=>!allowed.includes(key))
      ||Object.keys(body).some(key=>!allowed.includes(key)))
      invalid("Unexpected eligible-payer field");
    const field=(key:"centerId"|"studentProfileId"):string=>{
      const values=query.getAll(key);
      if(values.length>1||(values.length===1&&body[key]!==undefined))
        invalid("Ambiguous eligible-payer field");
      return requiredString(values.length?values[0]:body[key]);
    };
    const centerId=id<"center">(field("centerId"));
    const studentId=id<"student_profile">(field("studentProfileId"));
    if(request.resource?.centerId&&request.resource.centerId!==centerId)
      invalid("Sale eligible-payer selected Center mismatch");
    await access.authorize(principal,"billing.manage",{centerId});
    await access.authorize(principal,"student.profile.view",{centerId});
    return ok(await service.eligibleSalePayers(centerId,studentId));
  }

  if(method==="POST"&&path==="billing/sales"){
    const pathProgramId=id<"path_program">(requiredString(body.pathProgramId)),centerId=id<"center">(requiredString(body.centerId));
    // PAP-1350: independent Sale does NOT require RunningClass/Enrollment.
    await access.authorize(principal,"billing.manage",{centerId,pathId:pathProgramId});
    const replay=await commandReplayEvidence({method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body});
    const mode=await readSubscriptionUnitWriteMode(env.DB,context.environment);
    const createSale=mode==="RETIRED"?service.createContractualSale.bind(service):service.createSale.bind(service);
    return created(await createSale(context,{
      ...replay,
      payerParentUserId:id<"parent_user">(requiredString(body.payerParentUserId)),
      studentProfileId:id<"student_profile">(requiredString(body.studentProfileId)),
      centerId,pathProgramId,
      productPlanId:id<"product_plan">(requiredString(body.productPlanId)),
      ...(body.purchasedSessions===undefined?{}:{purchasedSessions:integer(body.purchasedSessions,1)}),
      contractualStartsOn:requiredString(body.contractualStartsOn),
      ...(body.contractualEndsOn===undefined?{}:{contractualEndsOn:nullableString(body.contractualEndsOn)}),
      deferActivation:false, // PAP-1350: immediate usable Sale; no placement gate.
      itemDiscountMinor:body.itemDiscountMinor===undefined?0:integer(body.itemDiscountMinor,0),
      billDiscountMinor:body.billDiscountMinor===undefined?0:integer(body.billDiscountMinor,0),
      dueOn:nullableString(body.dueOn),
      campaignReference:nullableString(body.campaignReference),
      createdByUserId:principal.userId,
    }));
  }

  if(method==="POST"&&path==="billing/open-studio/walkins"){
    const centerId=id<"center">(requiredString(body.centerId));
    await access.authorize(principal,"billing.manage",{centerId});
    const replay=await commandReplayEvidence({
      method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body
    });
    return created(await service.createOpenStudioWalkinBill(context,{
      ...replay,centerId,
      payerParentUserId:id<"parent_user">(requiredString(body.payerParentUserId)),
      pathCode:openStudioPath(body.pathCode),
      childName:nullableString(body.childName),
      createdByUserId:principal.userId
    }));
  }
  // PAP-1424 / PAP-1362: BO Draft-only CRU; never create Bill/Issue/payment here.
  const drafts=new BillDraftService(env.DB);
  const draftList=/^billing\/bill-drafts\/center\/([0-9a-f-]{36})$/.exec(path);
  if(method==="GET"&&draftList){
    const centerId=id<"center">(draftList[1]!);
    await access.authorize(principal,"billing.view",{centerId});
    return ok(await drafts.listByCenter(centerId));
  }
  if(method==="POST"&&path==="billing/bill-drafts"){
    const centerId=id<"center">(requiredString(body.centerId));
    await access.authorize(principal,"billing.manage",{centerId});
    const replay=await commandReplayEvidence({method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body});
    return created(await drafts.create(context,{
      ...replay,centerId,payerParentUserId:id<"parent_user">(requiredString(body.payerParentUserId)),
      billDiscountMinor:body.billDiscountMinor===undefined?0:integer(body.billDiscountMinor,0),
      dueOn:nullableString(body.dueOn),note:body.note===undefined?"":requiredOrEmptyString(body.note),
      actorUserId:principal.userId,
    }));
  }
  // PAP-1424: only an authorized Center Manager may inspect Issue eligibility.
  // No Issue/payment mutation is reachable from this read-only route.
  const draftPreview=/^billing\/bill-drafts\/([0-9a-f-]{36})\/issue-preview$/.exec(path);
  if(method==="GET"&&draftPreview){
    const draftId=id<"bill_draft">(draftPreview[1]!);
    const owner=await env.DB.prepare("SELECT center_id FROM bill_drafts WHERE id=?")
      .bind(draftId).first<{center_id:string}>();
    if(!owner)notFound();
    const centerId=id<"center">(owner.center_id);
    await access.authorize(principal,"billing.manage",{centerId});
    return ok(await drafts.preflightIssue(draftId,centerId));
  }
  // PAP-1424: Issue only at the already-authorized Center and exact Draft version.
  // This path rejects custom-price Drafts until separately approved authority exists.
  const draftIssue=/^billing\/bill-drafts\/([0-9a-f-]{36})\/issue$/.exec(path);
  if(method==="POST"&&draftIssue){
    const draftId=id<"bill_draft">(draftIssue[1]!);
    const owner=await env.DB.prepare("SELECT center_id FROM bill_drafts WHERE id=?")
      .bind(draftId).first<{center_id:string}>();
    if(!owner)notFound();
    const centerId=id<"center">(owner.center_id);
    await access.authorize(principal,"billing.manage",{centerId});
    const replay=await commandReplayEvidence({
      method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body
    });
    return created(await new BillIssueService(env.DB).issue(context,{
      ...replay,draftId,centerId,
      expectedVersion:integer(body.expectedVersion,1),actorUserId:principal.userId,
    }));
  }
  const draftItem=/^billing\/bill-drafts\/([0-9a-f-]{36})$/.exec(path);
  if(draftItem&&(method==="GET"||method==="PATCH")){
    const draftId=id<"bill_draft">(draftItem[1]!);
    const row=await env.DB.prepare("SELECT center_id FROM bill_drafts WHERE id=?")
      .bind(draftId).first<{center_id:string}>();
    if(!row)notFound();
    const centerId=id<"center">(row.center_id);
    await access.authorize(principal,method==="GET"?"billing.view":"billing.manage",{centerId});
    if(method==="GET"){
      if(request.resource?.centerId&&request.resource.centerId!==centerId)invalid("Bill Draft Center mismatch");
      const draft=await drafts.getByCenter(draftId,centerId);
      if(draft.status!=="DRAFT"||draft.issuedBillId!==null)return ok(draft);
      const linkedIdentity=matchBillLinkedRecord(
        await new BillTableReadService(env.DB).linkedRecord(centerId,{kind:"draft",id:draftId}),
        {centerId,draftId,billId:null,payerParentUserId:draft.payerParentUserId,draftVersion:draft.version,
          billVersion:null,studentProfileIds:draft.items.map(item=>item.studentProfileId)});
      return ok(linkedIdentity?{...draft,linkedIdentity}:draft);
    }
    return ok(await drafts.update(context,draftId,centerId,{
      expectedVersion:integer(body.expectedVersion,1),
      billDiscountMinor:integer(body.billDiscountMinor,0),
      dueOn:nullableString(body.dueOn),note:requiredOrEmptyString(body.note),
      actorUserId:principal.userId,
    }));
  }

  const draftLineMatch=/^billing\/bill-drafts\/([0-9a-f-]{36})\/items(?:\/([0-9a-f-]{36}))?$/.exec(path);
  if(draftLineMatch&&(method==="POST"||method==="PATCH"||method==="DELETE")){
    const draftId=id<"bill_draft">(draftLineMatch[1]!);
    const lineId=draftLineMatch[2]?id<"bill_draft_item">(draftLineMatch[2]):null;
    const owner=await env.DB.prepare("SELECT center_id FROM bill_drafts WHERE id=?")
      .bind(draftId).first<{center_id:string}>();
    if(!owner)notFound();
    const centerId=id<"center">(owner.center_id);
    await access.authorize(principal,"billing.manage",{centerId});
    if(method==="POST"&&!lineId){
      const replay=await commandReplayEvidence({
        method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body
      });
      return created(await drafts.addLine(context,draftId,centerId,{
        ...replay,subscriptionId:id<"subscription">(requiredString(body.subscriptionId)),
        expectedVersion:integer(body.expectedVersion,1),
        unitPriceMinor:integer(body.unitPriceMinor,0),
        discountAmountMinor:body.discountAmountMinor===undefined?0:integer(body.discountAmountMinor,0),
        descriptionSnapshot:requiredString(body.descriptionSnapshot),actorUserId:principal.userId,
      }));
    }
    if(method==="PATCH"&&lineId)return ok(await drafts.editLine(context,draftId,centerId,lineId,{
      expectedVersion:integer(body.expectedVersion,1),
      unitPriceMinor:integer(body.unitPriceMinor,0),
      discountAmountMinor:integer(body.discountAmountMinor,0),
      descriptionSnapshot:requiredString(body.descriptionSnapshot),actorUserId:principal.userId,
    }));
    if(method==="DELETE"&&lineId)return ok(await drafts.removeLine(context,draftId,centerId,lineId,{
      expectedVersion:integer(body.expectedVersion,1),actorUserId:principal.userId,
    }));
    notFound();
  }

  const billMatch=/^billing\/bills\/([0-9a-f-]{36})(?:\/(transactions|void))?$/.exec(path);
  if(billMatch){
    const billId=id<"bill">(billMatch[1]!),action=billMatch[2];
    const walkin=await env.DB.prepare("SELECT center_id FROM open_studio_walkin_bill_items WHERE bill_id=?")
      .bind(billId).first<{center_id:string}>();
    // PAP-1424 / PLT-BILL-HO: issued Draft Bills are Center-bound.
    const issuedDraft=await env.DB.prepare("SELECT id,center_id,version FROM bill_drafts WHERE issued_bill_id=? LIMIT 1")
      .bind(billId).first<{id:string;center_id:string;version:number}>();
    const scope=issuedDraft?{centerId:id<"center">(issuedDraft.center_id)}:
      walkin?{centerId:id<"center">(walkin.center_id)}:{};
    if(method==="GET"&&!action){
      if(issuedDraft&&request.resource?.centerId&&request.resource.centerId!==issuedDraft.center_id)invalid("Bill Center mismatch");
      // PAP-2806: independently issued subscription Bills derive READ scope
      // only from the immutable Sale line/Subscription owner, never from the
      // caller's selected Center or current Student affiliation. Leave writes unchanged.
      const saleCenter=!issuedDraft&&!walkin?await independentSaleBillCenter(env.DB,billId):null;
      if(saleCenter&&request.resource?.centerId&&request.resource.centerId!==saleCenter)invalid("Bill Center mismatch");
      if(!issuedDraft&&!walkin&&!saleCenter){
        const subscriptionBill=await env.DB.prepare("SELECT 1 ok FROM bill_items WHERE bill_id=? LIMIT 1").bind(billId).first<{ok:number}>();
        if(subscriptionBill)notFound();
      }
      await access.authorize(principal,"billing.view",saleCenter?{centerId:saleCenter}:scope);
      const summary=await service.billSummary(billId,body.asOfLocalDate===undefined?undefined:requiredString(body.asOfLocalDate));
      if(saleCenter&&await independentSaleBillCenter(env.DB,billId)!==saleCenter)notFound();
      if(!issuedDraft)return ok(summary);
      const centerId=id<"center">(issuedDraft.center_id),draftId=id<"bill_draft">(issuedDraft.id);
      const linkedIdentity=matchBillLinkedRecord(
        await new BillTableReadService(env.DB).linkedRecord(centerId,{kind:"issued",id:billId}),
        {centerId,draftId,billId,payerParentUserId:summary.bill.payerParentUserId,draftVersion:issuedDraft.version,
          billVersion:summary.bill.version,studentProfileIds:summary.items.map(item=>item.studentProfileId)});
      return ok(linkedIdentity?{...summary,linkedIdentity}:summary);
    }
    if(method==="POST"&&action==="transactions"){
      await access.authorize(principal,"billing.manage",scope);
      // No payment posting policy has been approved for new Bill Draft Issue.
      if(issuedDraft)unapprovedDraftBillFinance();
      if(walkin&&body.transactionKind==="PAYMENT"){
        if(body.paymentConfirmed!==true)invalid("Confirm actual payment collection before recording a walk-in payment");
        if((body.method==="BANK_TRANSFER"||body.method==="CARD")&&!nullableString(body.reference))
          invalid("A payment provider reference is required for bank/card walk-in payment");
      }
      const replay=await commandReplayEvidence({method:request.method,path:request.path,idempotencyKey:request.idempotencyKey,body});
      return created(await service.recordTransaction(context,billId,{
        ...replay,
        transactionKind:transactionKind(body.transactionKind),
        amountMinor:integer(body.amountMinor,1),
        occurredAt:requiredString(body.occurredAt),
        method:paymentMethod(body.method),
        reference:nullableString(body.reference),
        note:nullableString(body.note),
        createdByUserId:principal.userId,
      }));
    }
    if(method==="POST"&&action==="void"){
      // PAP-1424 / PLT-BILL-HO: Subscription Bill Void is HO-only.
      // BO must fail closed for every actor, including Founder; preserve unrelated
      // Specialty and Open Studio legacy Bill operations until separately scoped.
      await access.authorize(principal,"billing.manage",scope);
      // PAP-1424 / PLT-BILL-HO cross-branch parity with Core PR #1981:
      // BO cannot Void *any* Subscription Bill, including legacy single-Sale
      // Bills and new multi-line Draft-issued Bills. Founder Void is HO only.
      const subscriptionBill=await env.DB.prepare(
        "SELECT 1 ok FROM bill_items WHERE bill_id=? LIMIT 1"
      ).bind(billId).first<{ok:number}>();
      if(subscriptionBill)throw new DomainError({
        code:ErrorCode.AccessSurfaceDenied,
        message:"Subscription Bill Void is available only in Founder HO",
        category:"forbidden",httpStatus:403,
      });
      if(issuedDraft)unapprovedDraftBillFinance();
      return ok(await service.voidBill(context,billId,{
        expectedVersion:integer(body.expectedVersion,1),
        reason:requiredString(body.reason),
        voidedByUserId:principal.userId,
      }));
    }
  }

  const transactionVoid=/^billing\/transactions\/([0-9a-f-]{36})\/void$/.exec(path);
  if(method==="POST"&&transactionVoid){
    const trxId=id<"payment_transaction">(transactionVoid[1]!);
    const walkin=await env.DB.prepare(
      "SELECT w.center_id FROM payment_transactions t JOIN open_studio_walkin_bill_items w ON w.bill_id=t.bill_id WHERE t.id=?")
      .bind(trxId).first<{center_id:string}>();
    const issuedDraft=await env.DB.prepare(
      "SELECT d.center_id FROM payment_transactions t JOIN bill_drafts d ON d.issued_bill_id=t.bill_id WHERE t.id=?")
      .bind(trxId).first<{center_id:string}>();
    await access.authorize(principal,"billing.manage",
      issuedDraft?{centerId:id<"center">(issuedDraft.center_id)}:
      walkin?{centerId:id<"center">(walkin.center_id)}:{});
    if(issuedDraft)unapprovedDraftBillFinance();
    return ok(await service.voidTransaction(context,id<"payment_transaction">(transactionVoid[1]!),{
      expectedVersion:integer(body.expectedVersion,1),
      reason:requiredString(body.reason),
      voidedByUserId:principal.userId,
    }));
  }

  notFound();
}

function unapprovedDraftBillFinance():never{
  throw new DomainError({code:ErrorCode.AccessSurfaceDenied,
    message:"Issued Draft Bill payment and Void operations are not authorized on BO",
    category:"forbidden",httpStatus:403});
}
function ok(data:unknown):BillingDispatchResult{return{status:200,body:{data}};}
function created(data:unknown):BillingDispatchResult{return{status:201,body:{data}};}
function objectBody(value:unknown):Record<string,unknown>{
  if(value===undefined)return{};
  if(!value||typeof value!=="object"||Array.isArray(value))invalid("Billing request body must be an object");
  return value as Record<string,unknown>;
}
function requiredString(value:unknown):string{
  if(typeof value!=="string"||!value.trim())invalid("Required billing string is missing");return value.trim();
}
function requiredOrEmptyString(value:unknown):string{
  if(typeof value!=="string")invalid("Bill Draft note must be a string");
  return value;
}
function nullableString(value:unknown):string|null{
  if(value===undefined||value===null)return null;return requiredString(value);
}
function integer(value:unknown,min:number):number{
  if(!Number.isSafeInteger(value)||Number(value)<min)invalid("Billing integer is invalid");return Number(value);
}
function id<T extends string>(value:string):CanonicalId<T>{return parseCanonicalId<T>(value);}
function transactionKind(value:unknown):PaymentTransactionKind{
  if(value!=="PAYMENT"&&value!=="REFUND")invalid("Payment transaction kind is invalid");return value;
}
function openStudioPath(value:unknown):"AC"|"LPP"|"LPA"|"PH"{
 if(value!=="AC"&&value!=="LPP"&&value!=="LPA"&&value!=="PH")invalid("Choose AC/LPP/LPA/PH");
 return value;
}
function paymentMethod(value:unknown):PaymentMethod{
  if(value!=="CASH"&&value!=="BANK_TRANSFER"&&value!=="CARD"&&value!=="OTHER")invalid("Payment method is invalid");return value;
}
function invalid(message:string):never{
  throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}
function notFound():never{
  throw new DomainError({code:ErrorCode.NotFound,message:"Billing BO operation was not found",category:"not_found",httpStatus:404});
}
