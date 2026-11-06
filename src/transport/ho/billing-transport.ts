// PAP-1422 / PAP-1362 / PLT-BILL-HO: Founder HO Bills only (no BO route).
// The outer FounderControlPlane authenticates; this dispatcher rechecks the live
// active GLOBAL Founder role before returning financial data or mutating a Bill.
import type {FounderActorContext,RequestContext} from "../../app/request-context";
import {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {BillingService} from "../../modules/billing/application/billing-service";
import {BillGlobalIdentityProjection} from "../../modules/billing/application/bill-global-identity-projection";
import {BillTableReadService,billTablePage} from "../../modules/billing/application/bill-table-read-service";
import {BillCenterProvenanceReader} from "../../modules/billing/application/bill-center-provenance-reader";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import type {FounderRequest} from "../founder/founder-transport";

interface HoBillResult {status:number;body:{data:unknown}}
interface FounderUserRow {staff_member_id:string|null}
interface BillIdRow {id:string}
interface BillAuditRow {
  occurred_at:string;actor_type:string;actor_id:string|null;action:string;
  outcome:string;payload_json:string;
}

/** Routes are private to FounderControlPlane. No HO Create/Issue/Payment. */
export async function dispatchFounderBill(
  env:Env,request:FounderRequest,actor:FounderActorContext,context:RequestContext,
):Promise<HoBillResult|null>{
  const method=request.method.toUpperCase();
  const path=request.path.replace(/^\/+|\/+$/g,"");
  const list=path==="billing/bills";
  const table=/^billing\/bill-table\/center\/([0-9a-f-]{36})(?:\?.*)?$/.exec(path);
  const detail=/^billing\/bills\/([0-9a-f-]{36})(?:\/(void))?$/.exec(path);
  if(!list&&!detail&&!table)return null;

  if(actor.actorType!=="founder"||!isCanonicalId(actor.subject)||
     context.actor?.actorType!=="founder"||context.actor.subject!==actor.subject)deny();
  const founder=await env.DB.prepare("SELECT staff_member_id FROM access_users WHERE id=?")
    .bind(actor.subject).first<FounderUserRow>();
  if(!founder)deny();
  if(founder.staff_member_id&&!isCanonicalId(founder.staff_member_id))deny();
  const principal:AccessPrincipal={
    userId:parseCanonicalId<"access_user">(actor.subject),
    staffMemberId:founder.staff_member_id?parseCanonicalId<"staff_member">(founder.staff_member_id):null,
    externalProvider:"support",externalSubject:actor.subject,email:actor.email??"",
  };
  const access=new AccessService(env.DB);
  await access.authorizeFounderHo(principal);
  if(table&&method==="GET"){
    const centerId=parseCanonicalId<"center">(table[1]!);
    await access.authorize(principal,"billing.view",{centerId});
    return {status:200,body:{data:await new BillTableReadService(env.DB).page(centerId,billTablePage(path))}};
  }

  const service=new BillingService(env.DB);
  if(list&&method==="GET"){
    await access.authorize(principal,"billing.view",{});
    // Only Subscription Bills. Specialty and Open Studio are separate scopes.
    const rows=(await env.DB.prepare("SELECT b.id FROM bills b WHERE EXISTS "+
      "(SELECT 1 FROM bill_items bi WHERE bi.bill_id=b.id) "+
      "ORDER BY b.created_at DESC,b.id DESC LIMIT 100").all<BillIdRow>()).results;
    const items=await Promise.all(rows.map(row=>service.billSummary(parseCanonicalId<"bill">(row.id))));
    // PAP-1527: one read-only provenance query for the HO page, not N+1.
    // Historical Bills without authoritative Draft Issue remain UNAVAILABLE.
    const centers=await new BillCenterProvenanceReader(env.DB).lookupBatch(items.map(item=>item.bill.id));
    // PAP-1539: explicit custom GLOBAL grant and current Issue/Guardian/Center.
    const subjects=await new BillGlobalIdentityProjection(env.DB)
      .project(principal.userId,items,new Date().toISOString());
    return {status:200,body:{data:items.map(item=>({
      ...item,originCenter:centers.get(item.bill.id)??{state:"UNAVAILABLE",centerId:null,centerName:null},
      billSubjects:subjects.get(item.bill.id),
    }))}};
  }
  if(!detail)notAllowed();
  const billId=parseCanonicalId<"bill">(detail[1]!);
  const billItem=await env.DB.prepare("SELECT 1 ok FROM bill_items WHERE bill_id=? LIMIT 1")
    .bind(billId).first<{ok:number}>();
  if(!billItem)notFound();

  if(!detail[2]&&method==="GET"){
    await access.authorize(principal,"billing.view",{});
    const [summary,audits]=await Promise.all([
      service.billSummary(billId),
      env.DB.prepare("SELECT occurred_at,actor_type,actor_id,action,outcome,payload_json "+
        "FROM audit_events WHERE subject_type='bill' AND subject_id=? "+
        "ORDER BY occurred_at DESC,id DESC LIMIT 100").bind(billId).all<BillAuditRow>(),
    ]);
    const originCenter=await new BillCenterProvenanceReader(env.DB).lookup(billId);
    const subjects=await new BillGlobalIdentityProjection(env.DB)
      .project(principal.userId,[summary],new Date().toISOString());
    return {status:200,body:{data:{...summary,originCenter,billSubjects:subjects.get(billId),
      history:audits.results.map(x=>({
      occurredAt:x.occurred_at,actorType:x.actor_type,actorId:x.actor_id,
      action:x.action,outcome:x.outcome,payloadJson:x.payload_json,
    }))}}};
  }

  if(detail[2]==="void"&&method==="POST"){
    const body=request.body;
    if(!body||typeof body!=="object"||Array.isArray(body))invalid();
    const input=body as Record<string,unknown>;
    if(Object.keys(input).some(key=>!["expectedVersion","reason","confirmed"].includes(key))||
      input.confirmed!==true||!Number.isSafeInteger(input.expectedVersion)||
      Number(input.expectedVersion)<1||typeof input.reason!=="string"||
      !input.reason.trim()||input.reason.trim().length>500)invalid();
    // BillingService blocks confirmed payments/refunds and writes the Void +
    // immutable audit atomically; no payment posting or refund route is exposed.
    return {status:200,body:{data:await service.voidBill(context,billId,{
      expectedVersion:Number(input.expectedVersion),reason:input.reason.trim(),
      voidedByUserId:principal.userId,
    })}};
  }
  notAllowed();
}
function deny():never{
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,
    message:"Bills HO requires an active GLOBAL Founder",
    category:"forbidden",httpStatus:403});
}
function notFound():never{
  throw new DomainError({code:ErrorCode.NotFound,message:"Subscription Bill not found",
    category:"not_found",httpStatus:404});
}
function notAllowed():never{
  throw new DomainError({code:ErrorCode.MethodNotAllowed,
    message:"Bills HO supports read and confirmed unpaid Void only",
    category:"validation",httpStatus:405});
}
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,
    message:"Bills HO Void requires expectedVersion, confirmed=true and a reason",
    category:"validation",httpStatus:400});
}
