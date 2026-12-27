// PAP-3087: private Core BO command. Historical rows are sealed before commit.
import type {RequestContext} from "../../../app/request-context";
import type {AccessService} from "../../access-control/application/access-service";
import type {AccessPrincipal} from "../../access-control/domain/types";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import {pinoLocalDate} from "../../../platform/time/pino-calendar";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";

function invalid():never {
  throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid historical Bill evidence",category:"validation",httpStatus:400});
}
function denied():never {
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Historical import requires Staging Founder",category:"forbidden",httpStatus:403});
}
function conflict():never {
  throw new DomainError({code:ErrorCode.Conflict,message:"Historical Bill conflict. Reconcile before retry.",category:"conflict",httpStatus:409});
}
function object(value:unknown,keys:string[]):Record<string,unknown> {
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))invalid();
  return value as Record<string,unknown>;
}
function text(value:unknown){
  return typeof value==="string"&&value.trim()===value&&value.length>0?value:invalid();
}
function amount(value:unknown){
  return typeof value==="number"&&Number.isSafeInteger(value)&&value>0?value:invalid();
}
function date(value:unknown){
  const v=text(value);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)invalid();
  return v;
}
function source(value:unknown){
  const v=text(value);
  return /^[0-9a-f]{32}$/.test(v)?v:invalid();
}
function list(value:unknown){
  if(!Array.isArray(value)||!value.length||value.length>10)invalid();
  return value as unknown[];
}
export async function importHistoricalBill(db:D1Database,ctx:RequestContext,
 access:Pick<AccessService,"authorize"|"authorizeSurface"|"hasFounderCenterAuthority">,
 principal:AccessPrincipal,selected:string|undefined,input:unknown,
 replay:{idempotencyKeyHash:string;requestFingerprint:string}){
  if(ctx.environment!=="staging"||ctx.actor?.actorType!=="user"||ctx.actor.actorId!==principal.userId||
    ctx.actor.support||principal.externalProvider==="support")denied();
  const b=object(input,["centerId","payerParentUserId","lines","payments","total","scope"]);
  const centerId=parseCanonicalId<"center">(text(b.centerId));
  if(centerId!==selected||!await access.hasFounderCenterAuthority(principal,centerId))denied();
  await access.authorizeSurface(principal,"BO",{centerId});
  await access.authorize(principal,"billing.manage",{centerId});
  await access.authorize(principal,"billing.view",{centerId});
  await access.authorize(principal,"student.profile.view",{centerId});
  if(b.scope!=="HISTORY_ONLY")invalid();
  const at=new Date().toISOString(),today=pinoLocalDate(at);
  const payer=parseCanonicalId<"parent_user">(text(b.payerParentUserId)),total=amount(b.total);
  const payments=list(b.payments).map(value=>{
    const r=object(value,["source","day","method","amount"]);
    const day=date(r.day),method=text(r.method);
    if(day>today||!["Cash","Credit Card","Fundiin","Personal","Bank","Card","Other","UNKNOWN"].includes(method))invalid();
    return {source:source(r.source),day,method,amount:amount(r.amount)};
  });
  const lines=list(b.lines).map(value=>{
    const r=object(value,["studentProfileId","pathProgramId","productPlanId","planVersion","start","end","sessions","gross","net","label"]);
    const start=date(r.start),end=date(r.end),label=text(r.label);
    const gross=amount(r.gross),net=amount(r.net);
    if(start>end||end>=today||label.length>200||gross<net)invalid();
    return {start,end,gross,net,label,sessions:amount(r.sessions),version:amount(r.planVersion),
      student:parseCanonicalId<"student_profile">(text(r.studentProfileId)),
      path:parseCanonicalId<"path_program">(text(r.pathProgramId)),plan:parseCanonicalId<"product_plan">(text(r.productPlanId))};
  });
  if(new Set(payments.map(r=>r.source)).size!==payments.length||
    payments.reduce((n,r)=>n+r.amount,0)!==total||lines.reduce((n,r)=>n+r.net,0)!==total||
    new Set(lines.map(r=>[r.student,r.path,r.start,r.end].join("/"))).size!==lines.length)invalid();
  for(const l of lines){
    await access.authorize(principal,"membership.subscription.manage",{centerId,pathId:l.path});
    await access.authorize(principal,"membership.subscription.view",{centerId,pathId:l.path});
  }
  const existing=await db.prepare("SELECT bill_id,center_id,actor_id,fingerprint FROM historical_bill_imports WHERE request_key=?")
    .bind(replay.idempotencyKeyHash).first<{bill_id:string;center_id:string;actor_id:string;fingerprint:string}>();
  if(existing){
    if(existing.center_id!==centerId||existing.actor_id!==principal.userId||existing.fingerprint!==replay.requestFingerprint)conflict();
    return {billId:existing.bill_id,scope:"HISTORY_ONLY",replayed:true};
  }
  const billId=createCanonicalId<"bill">(),actor=principal.userId;
  const statements=[db.prepare("INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,created_at,updated_at,version) VALUES(?,?,'VND',0,?,?,1)").bind(billId,payer,at,at)];
  for(const l of lines){
    const subscription=createCanonicalId<"subscription">();
    statements.push(db.prepare(`INSERT INTO subscriptions(id,center_id,student_profile_id,path_program_id,lifecycle,
      service_starts_on,contractual_starts_on,contractual_ends_on,weekly_session_commitment,
      commercial_reference,product_plan_id,term_weeks,purchased_sessions,created_at,updated_at,version)
      VALUES(?,?,?,?,'DRAFT',?,?,?,(SELECT cadence FROM product_plans WHERE id=? AND enabled=1 AND version=? AND currency='VND' AND list_price_minor=?),
        ?,?,(SELECT term_weeks FROM product_plans WHERE id=?),?,?,?,1)`)
      .bind(subscription,centerId,l.student,l.path,l.start,l.start,l.end,l.plan,l.version,l.gross,
        "bill:"+billId,l.plan,l.plan,l.sessions,at,at));
    statements.push(db.prepare(`INSERT INTO bill_items(id,bill_id,product_plan_id,student_profile_id,subscription_id,
      quantity,unit_price_minor,discount_amount_minor,description_snapshot,created_at) VALUES(?,?,?,?,?,1,?,?,?,?)`)
      .bind(createCanonicalId<"bill_item">(),billId,l.plan,l.student,subscription,l.gross,l.gross-l.net,l.label,at));
  }
  statements.push(db.prepare(`INSERT INTO historical_bill_imports(bill_id,center_id,actor_id,source_key,request_key,fingerprint,imported_at)
    VALUES(?,?,?,?,?,?,?)`).bind(billId,centerId,actor,payments.map(r=>r.source).sort()[0]!,
      replay.idempotencyKeyHash,replay.requestFingerprint,at));
  for(const p of payments){
    const paymentId=createCanonicalId<"payment_transaction">();
    const method=p.method==="Cash"?"CASH":p.method==="Bank"?"BANK_TRANSFER":["Credit Card","Card"].includes(p.method)?"CARD":"OTHER";
    statements.push(db.prepare(`INSERT INTO payment_transactions(id,bill_id,transaction_kind,amount_minor,occurred_at,method,
      reference,note,status,created_by_user_id,created_at,updated_at,version) VALUES(?,?,'PAYMENT',?,?,?,?,?,'CONFIRMED',?,?,?,1)`)
      .bind(paymentId,billId,p.amount,p.day,method,"Notion:"+p.source,"Notion Bills | Payment Date (date only) | Payment Method: "+p.method,actor,at,at));
    statements.push(db.prepare("INSERT INTO historical_payment_sources(source_key,bill_id,payment_id) VALUES(?,?,?)")
      .bind(p.source,billId,paymentId));
  }
  statements.push(new AuditRepository(db).prepareAppend(createAuditEvent(ctx,"billing.history_imported","bill",billId,
    {centerId,actorId:actor,total,sourceKeys:payments.map(r=>r.source),lineCount:lines.length},undefined,at)));
  try{await new D1AtomicWriter(db).commit(statements);}
  catch(error){
    if(error instanceof Error&&/constraint|HISTORICAL_|BILLING_|SUBSCRIPTION_/i.test(error.message))conflict();
    throw error;
  }
  return {billId,scope:"HISTORY_ONLY",replayed:false};
}
