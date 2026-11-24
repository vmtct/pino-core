import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {BillingService} from "../src/modules/billing/application/billing-service";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB;
const now="2026-10-31T01:00:00.000Z";
const billing=new BillingService(db,()=>new Date(now));
const ctx=()=>createRequestContext("development");
function nonceHash(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("")}
async function fixture(){
 const actor=createCanonicalId<"access_user">(),parent=createCanonicalId<"parent_user">();
 const center=createCanonicalId<"center">(),contact=createCanonicalId<"parent_contact_identifier">();
 const proof=createCanonicalId<"parent_center_proof">(),request=createCanonicalId<"request">();
 const at="2026-10-30T00:00:00.000Z";
 await db.batch([
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
   .bind(center,"qa-os-billing-"+center.slice(-12), "OS billing QA "+center.slice(-12),at,at),
  db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'OS walkin Parent','ACTIVE',?,?,1)")
   .bind(parent,at,at),
  db.prepare("INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at) VALUES(?,?,'EMAIL',?,1,?,?)")
   .bind(contact,parent,center.slice(-12)+"@example.test",at,at),
  db.prepare("INSERT INTO open_studio_parent_center_proofs(id,parent_user_id,center_id,verified_contact_id,method,verified_by_user_id,verified_at,request_id) VALUES(?,?,?,?,'VERIFIED_CONTACT_ONSITE',?,?,?)")
   .bind(proof,parent,center,contact,actor,at,request)
 ]);
 return {actor,parent,center,contact,proof};
}
function input(f:Awaited<ReturnType<typeof fixture>>){
 return {payerParentUserId:f.parent,centerId:f.center,pathCode:"LPA" as const,
  childName:"Walk-in only",createdByUserId:f.actor,
  idempotencyKeyHash:nonceHash(),requestFingerprint:nonceHash()};
}
describe("PAP-1231 canonical no-Pass walk-in bill",()=>{
 it("creates a 190000 VND OPEN bill without Student, Subscription, Pass or fake payment and replays exactly once",async()=>{
  const f=await fixture(),params=input(f);
  const first=await billing.createOpenStudioWalkinBill(ctx(),params);
  expect(first.paymentState).toBe("OPEN");
  expect(first.balanceMinor).toBe(190000);
  expect(first.collectedAmountMinor).toBe(0);
  expect(first.bill.currency).toBe("VND");
  expect(first.items).toHaveLength(0);
  expect(first.specialtyItems).toHaveLength(0);
  expect(first.walkinItems).toMatchObject([{centerId:f.center,pathCode:"LPA",unitPriceMinor:190000,childName:"Walk-in only"}]);
  const again=await billing.createOpenStudioWalkinBill(ctx(),params);
  expect(again.bill.id).toBe(first.bill.id);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM open_studio_walkin_bill_items WHERE bill_id=?")
    .bind(first.bill.id).first<{n:number}>()).toMatchObject({n:1});
  expect(await db.prepare("SELECT COUNT(*) AS n FROM payment_transactions WHERE bill_id=?")
    .bind(first.bill.id).first<{n:number}>()).toMatchObject({n:0});
  await expect(billing.createOpenStudioWalkinBill(ctx(),{...params,requestFingerprint:nonceHash()})).rejects.toThrow();
 });
 it("uses the original canonical payment writer for real payment, balance, replay and overpayment protection",async()=>{
  const f=await fixture(),params=input(f);
  const invoice=await billing.createOpenStudioWalkinBill(ctx(),params);
  const payment={transactionKind:"PAYMENT" as const,amountMinor:190000,occurredAt:now,
   method:"BANK_TRANSFER" as const,reference:"OS-REAL-RECONCILIATION",note:"Confirmed by cashier",
   createdByUserId:f.actor,idempotencyKeyHash:nonceHash(),requestFingerprint:nonceHash()};
  const posted=await billing.recordTransaction(ctx(),invoice.bill.id,payment);
  expect(posted.status).toBe("CONFIRMED");
  expect((await billing.recordTransaction(ctx(),invoice.bill.id,payment)).id).toBe(posted.id);
  const paid=await billing.billSummary(invoice.bill.id);
  expect(paid).toMatchObject({paymentState:"PAID",collectedAmountMinor:190000,balanceMinor:0});
  await expect(billing.recordTransaction(ctx(),invoice.bill.id,{...payment,idempotencyKeyHash:nonceHash(),requestFingerprint:nonceHash(),amountMinor:1})).rejects.toThrow();
  await expect(db.prepare("DELETE FROM open_studio_walkin_bill_items WHERE bill_id=?").bind(invoice.bill.id).run()).rejects.toThrow(/IMMUTABLE/);
 });
 it("fails closed for foreign Center or revoked verification; never fabricates eligibility",async()=>{
  const f=await fixture();
  const otherCenter=createCanonicalId<"center">();
  const at="2026-10-30T00:00:00.000Z";
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(otherCenter,"qa-os-other-"+otherCenter.slice(-12),"Other QA center",at,at).run();
  await expect(billing.createOpenStudioWalkinBill(ctx(),{...input(f),centerId:otherCenter})).rejects.toThrow();
  await db.prepare("UPDATE open_studio_parent_center_proofs SET revoked_at=?,revoked_by_user_id=?,version=version+1 WHERE id=?")
   .bind(now,f.actor,f.proof).run();
  await expect(billing.createOpenStudioWalkinBill(ctx(),input(f))).rejects.toThrow();
 });
});
