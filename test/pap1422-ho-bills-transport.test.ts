// PAP-1422 / PAP-1362 PLT-BILL-HO — Founder Bills HO read/void transport.
import "./helpers/enable-legacy-person-actor-fixture-views";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {BillingService} from "../src/modules/billing/application/billing-service";
import {BillDraftService} from "../src/modules/billing/application/bill-draft-service";
import {BillIssueService} from "../src/modules/billing/application/bill-issue-service";
import {canonicalParentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeFounderRequest} from "../src/transport/founder/founder-transport";

const db=env.DB,at="2026-11-04T04:00:00.000Z";
const context=()=>createRequestContext("development");
const billing=new BillingService(db,()=>new Date(at));
const proof=(v:string)=>v.repeat(64);
let founderId:CanonicalId<"access_user">;
let centerId:CanonicalId<"center">; // PAP-1350 required direct Sale fixture
let nonFounderId:CanonicalId<"access_user">;
let parentId:CanonicalId<"parent_user">;
let studentId:CanonicalId<"student_profile">;
let pathId:CanonicalId<"path_program">;
let unpaidBillId:CanonicalId<"bill">;
let unpaidVersion:number;
let paidBillId:CanonicalId<"bill">;
const call=(method:string,path:string,body?:unknown,subject?:string)=>
  executeFounderRequest({DB:db,APP_ENV:"development"} as Env,{method,path,...(body===undefined?{}:{body})},
    {actorType:"founder",subject:subject??founderId});

beforeAll(async()=>{
 const boot=await ensureFounderBootstrap(db,context(),"pap1422-ho-founder@pino.invalid");
 founderId=boot.founderUserId;
 nonFounderId=createCanonicalId<"access_user">();
 parentId=createCanonicalId<"parent_user">();
  centerId=createCanonicalId<"center">();
 await db.batch([
   db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
     .bind(nonFounderId,at,at),
   db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'PAP1422 Payer','ACTIVE',?,?,1)")
     .bind(parentId,at,at),
 ]);
 await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
   .bind(centerId,"pap1422-ho-bill-center","PAP1422 HO Billing Center",at,at).run();
 studentId=(await new StudentProfileService(db,()=>new Date(at)).create(context(),{
   displayName:"PAP1422 Learner",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY",
 })).id;
 pathId=(await new PathProgramService(db,()=>new Date(at)).create(context(),{
   code:"pap1422-ho-bill",displayName:"PAP1422 HO Billing",
 })).id;
 await db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) "+
   "VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
   .bind(createCanonicalId<"guardian_relationship">(),studentId,parentId,"2026-01-01T00:00:00.000Z",at,at).run();
 await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)")
    .bind(studentId,centerId,"PAP1350-PAP1422",at,founderId).run();
  const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===12&&p.enabled)!;
 const base={centerId,payerParentUserId:parentId,studentProfileId:studentId,pathProgramId:pathId,
   productPlanId:plan.id,contractualStartsOn:"2026-11-04",deferActivation:true,
   itemDiscountMinor:0,billDiscountMinor:0,dueOn:"2026-11-20",createdByUserId:founderId};
 const unpaid=await billing.createSale(context(),{
   ...base,idempotencyKeyHash:proof("a"),requestFingerprint:proof("b"),
 });
 unpaidBillId=unpaid.bill.bill.id;unpaidVersion=unpaid.bill.bill.version;
 const paid=await billing.createSale(context(),{
   ...base,idempotencyKeyHash:proof("c"),requestFingerprint:proof("d"),
 });
 paidBillId=paid.bill.bill.id;
 await billing.recordTransaction(context(),paidBillId,{
   transactionKind:"PAYMENT",amountMinor:100000,occurredAt:at,method:"CASH",
   createdByUserId:founderId,idempotencyKeyHash:proof("e"),requestFingerprint:proof("f"),
 });
});
describe("PAP-1422 PLT-BILL-HO Founder-only Bill read/void",()=>{
 it("requires an active global Founder for list, detail and Void even with a spoofed actor label",async()=>{
   for(const [method,path,body] of [
     ["GET","billing/bills",undefined],
     ["GET",`billing/bills/${unpaidBillId}`,undefined],
     ["POST",`billing/bills/${unpaidBillId}/void`,{expectedVersion:unpaidVersion,reason:"Unauthorized",confirmed:true}],
   ] as const){
     const denied=await call(method,path,body,nonFounderId);
     expect(denied.status).toBe(403);
   }
   expect((await billing.billSummary(unpaidBillId)).bill.voidedAt).toBeNull();
 });
 it("lists Subscription Bills for Founder and returns immutable payment/line/history read data",async()=>{
   const listed=await call("GET","billing/bills");
   expect(listed.status).toBe(200);
   const rows=(listed.body as {data:Array<{bill:{id:string}}>} ).data;
   expect(rows.some(row=>row.bill.id===unpaidBillId)).toBe(true);
   expect(rows.some(row=>row.bill.id===paidBillId)).toBe(true);
   const detail=await call("GET",`billing/bills/${paidBillId}`);
   expect(detail.status).toBe(200);
   expect(detail.body).toMatchObject({data:{paymentState:"PARTIALLY_PAID",items:[{quantity:1}],
     transactions:[{transactionKind:"PAYMENT",amountMinor:100000}]}});
   expect(Array.isArray((detail.body as {data:{history:unknown}}).data.history)).toBe(true);
 });
 it("PAP-2477 reveals only exact authorized Draft-origin linked names on HO list and Detail",async()=>{
   const payer=createCanonicalId<"parent_user">(),sub=createCanonicalId<"subscription">();
   const learner=(await new StudentProfileService(db,()=>new Date(at)).create(context(),{
     displayName:"HO Linked Learner",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY",
   })).id;
   const plan=(await billing.listProductPlans()).find(p=>p.cadence===2&&p.termWeeks===12&&p.enabled)!;
   await db.batch([
     ...canonicalParentFixtureStatements(db,{parentUserId:payer,fullName:"HO Linked Payer",createdAt:at}).statements,
     db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
       .bind(createCanonicalId<"guardian_relationship">(),learner,payer,"2026-01-01T00:00:00.000Z",at,at),
     db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)")
       .bind(learner,centerId,"PAP2477-HO",at,founderId),
     db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_starts_on,contractual_ends_on,weekly_session_commitment,commercial_reference,product_plan_id,term_weeks,activation_requires_placement,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?,?,?,?,1)")
       .bind(sub,learner,pathId,"2026-11-05","2026-11-05","2027-01-28",2,"ho-linked:"+sub,plan.id,12,1,at,at),
   ]);
   const drafts=new BillDraftService(db,()=>new Date(at)),issuer=new BillIssueService(db,()=>new Date(at));
   const draft=await drafts.create(context(),{centerId,payerParentUserId:payer,billDiscountMinor:0,dueOn:null,note:"Synthetic",actorUserId:founderId,idempotencyKeyHash:proof("1"),requestFingerprint:proof("2")});
   const ready=await drafts.addLine(context(),draft.id,centerId,{subscriptionId:sub,expectedVersion:draft.version,unitPriceMinor:plan.listPriceMinor,discountAmountMinor:0,descriptionSnapshot:"Synthetic",actorUserId:founderId,idempotencyKeyHash:proof("3"),requestFingerprint:proof("4")});
   const issued=await issuer.issue(context(),{draftId:draft.id,centerId,expectedVersion:ready.version,actorUserId:founderId,idempotencyKeyHash:proof("5"),requestFingerprint:proof("6")});
   const key=issued.bill.bill.id;
   const detail=await call("GET",`billing/bills/${key}`);
   expect(detail.status).toBe(200);
   const receipt={draftId:draft.id,billId:key,centerId,payerParentUserId:payer,draftVersion:issued.draft.version,billVersion:issued.bill.bill.version,
     payerDisplay:{state:"AVAILABLE",label:"HO Linked Payer"},students:[{studentProfileId:learner,display:{state:"AVAILABLE",label:"HO Linked Learner"}}],studentsTruncated:false,distinctStudentCount:1};
   expect(detail.body).toMatchObject({data:{linkedIdentity:receipt}});
   const listed=await call("GET","billing/bills");
   expect(listed.status).toBe(200);
   const rows=(listed.body as {data:Array<{bill:{id:string};linkedIdentity?:unknown}>}).data;
   expect(rows.find(r=>r.bill.id===key)?.linkedIdentity).toEqual(receipt);
   expect(rows.find(r=>r.bill.id===paidBillId)?.linkedIdentity).toBeUndefined();
   const denied=await call("GET",`billing/bills/${key}`,undefined,nonFounderId);
   expect(denied.status).toBe(403);expect(JSON.stringify(denied.body)).not.toContain("HO Linked");
   await db.prepare("UPDATE guardian_relationships SET status='ENDED',effective_until_exclusive=?,updated_at=?,version=version+1 WHERE student_id=? AND parent_user_id=?").bind("2026-11-05T00:00:00.000Z",at,learner,payer).run();
   const revoked=await call("GET",`billing/bills/${key}`);
   expect(revoked.status).toBe(200);expect(revoked.body).toMatchObject({data:{linkedIdentity:{payerDisplay:{state:"REDACTED",label:null},students:[{studentProfileId:learner,display:{state:"REDACTED",label:null}}]}}});
 });
 it("refuses paid/partial Bills and invalid or unconfirmed Void without changing audit",async()=>{
   const paid=(await billing.billSummary(paidBillId)).bill;
   for(const body of [
     {expectedVersion:paid.version,reason:"Paid receipt",confirmed:true},
     {expectedVersion:unpaidVersion,reason:"No explicit confirmation",confirmed:false},
     {expectedVersion:unpaidVersion,confirmed:true},
   ]){
     const target=body.reason==="Paid receipt"?paidBillId:unpaidBillId;
     const denied=await call("POST",`billing/bills/${target}/void`,body);
     expect(denied.status).toBe(target===paidBillId?409:400);
   }
   const voidCount=await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='billing.bill_voided'")
     .bind(unpaidBillId).first<{n:number}>();
   expect(voidCount?.n).toBe(0);
   expect((await billing.billSummary(unpaidBillId)).bill.voidedAt).toBeNull();
 });
 it("voids only an unpaid Subscription Bill once, preserving item and audit history",async()=>{
   const result=await call("POST",`billing/bills/${unpaidBillId}/void`,
     {expectedVersion:unpaidVersion,reason:"Duplicate parent purchase",confirmed:true});
   expect(result.status).toBe(200);
   expect(result.body).toMatchObject({data:{paymentState:"VOID"}});
   expect(typeof (result.body as {data:{bill:{voidedAt:unknown}}}).data.bill.voidedAt).toBe("string");
   const again=await call("POST",`billing/bills/${unpaidBillId}/void`,
     {expectedVersion:unpaidVersion,reason:"Repeat void",confirmed:true});
   expect(again.status).toBe(409);
   const audit=await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='billing.bill_voided'")
     .bind(unpaidBillId).first<{n:number}>();
   expect(audit?.n).toBe(1);
   const summary=await billing.billSummary(unpaidBillId);
   expect(summary.items).toHaveLength(1);
   const detail=await call("GET",`billing/bills/${unpaidBillId}`);
   const history=(detail.body as {data:{history:Array<{action:string}>}}).data.history;
   expect(history.some(entry=>entry.action==="billing.bill_voided")).toBe(true);
 });
});
