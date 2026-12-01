// PAP-1424 / PAP-1362 / PLT-BILL-HO — atomic exact-list-price Issue only.
import {env} from "cloudflare:test";
import {canonicalParentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {BillDraftService} from "../src/modules/billing/application/bill-draft-service";
import type {BillLinkedRecord} from "../src/modules/billing/application/bill-table-read-service";
import {BillIssueService} from "../src/modules/billing/application/bill-issue-service";
import {BillingService} from "../src/modules/billing/application/billing-service";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchBillingTransport} from "../src/transport/bo/billing-transport";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";

const db=env.DB,stamp="2026-11-04T03:00:00.000Z",clock=()=>new Date(stamp);
const context=()=>createRequestContext("development");
const drafts=new BillDraftService(db,clock),issuer=new BillIssueService(db,clock);
const actor=createCanonicalId<"access_user">(),center=createCanonicalId<"center">(),
 payer=createCanonicalId<"parent_user">();
const hash=(x:string)=>x.charCodeAt(0).toString(16).padStart(2,"0").repeat(32);
let price:number,pathId:CanonicalId<"path_program">;
const subIds:Array<CanonicalId<"subscription">>=[];
beforeAll(async()=>{
 await db.batch([
   db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
     .bind(actor,stamp,stamp),
   db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
     .bind(center,"pap1424-issue-"+center.slice(0,8),"Bill Issue Test Center",stamp,stamp),
   ...canonicalParentFixtureStatements(db,{parentUserId:payer,fullName:"Bill Issue Parent",createdAt:stamp}).statements,
 ]);
 pathId=(await new PathProgramService(db,clock).create(context(),{
   code:"bill-issue-"+center.slice(0,8),displayName:"Bill Issue Path",
 })).id;
 const plan=await db.prepare(
   "SELECT id,list_price_minor FROM product_plans WHERE cadence=2 AND term_weeks=12 AND enabled=1"
 ).first<{id:string;list_price_minor:number}>();
 if(!plan)throw Error("Missing enabled 12-week Plan fixture");
 price=plan.list_price_minor;
 const students=new StudentProfileService(db,clock);
 for(let i=0;i<5;i++){
   const student=(await students.create(context(),{
     displayName:"Issue Learner "+i,birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY",
   })).id;
   const sub=createCanonicalId<"subscription">();
   await db.batch([
     db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
       .bind(createCanonicalId<"guardian_relationship">(),student,payer,"2026-01-01T00:00:00.000Z",stamp,stamp),
     db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)")
       .bind(student,center,"PAP-1424-issue-test",stamp,actor),
     db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_starts_on,contractual_ends_on,weekly_session_commitment,commercial_reference,product_plan_id,term_weeks,activation_requires_placement,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?,?,?,?,1)")
       .bind(sub,student,pathId,"2026-11-05","2026-11-05","2027-01-28",2,
         "issue:"+sub,plan.id,12,1,stamp,stamp),
   ]);
   subIds.push(sub);
 }
});
async function newDraft(key:string,discount=0){
 return drafts.create(context(),{
   centerId:center,payerParentUserId:payer,billDiscountMinor:discount,dueOn:"2026-11-20",
   note:"PAP-1424 Issue fixture",actorUserId:actor,
   idempotencyKeyHash:hash(key),requestFingerprint:hash("z"),
 });
}
async function addLine(draftId:CanonicalId<"bill_draft">,sub:CanonicalId<"subscription">,version:number,key:string){
 return drafts.addLine(context(),draftId,center,{
   subscriptionId:sub,expectedVersion:version,unitPriceMinor:price,
   discountAmountMinor:100000,descriptionSnapshot:"12 weeks path tuition",actorUserId:actor,
   idempotencyKeyHash:hash(key),requestFingerprint:hash("y"),
 });
}
function input(draftId:CanonicalId<"bill_draft">,expectedVersion:number,key:string){
 return {draftId,centerId:center,expectedVersion,actorUserId:actor,
   idempotencyKeyHash:hash(key),requestFingerprint:hash("x")};
}
describe("PAP-1424 exact-price atomic Issue contract",()=>{
 it("rejects BO Issue when billing.manage Center ACL denies, with zero Bill mutation",async()=>{
   const draft=await newDraft("m");
   let checkedCenter:string|null=null;
   const access={
     authorizeSurfaceEntry:async()=>{},
     authorize:(_p:AccessPrincipal,permission:string,scope:{centerId?:string})=>{
       expect(permission).toBe("billing.manage");
       checkedCenter=scope.centerId??null;
       return Promise.reject(new Error("DENIED_BY_CENTER_ACL"));
     },
   } as unknown as AccessService;
   const principal={userId:actor} as AccessPrincipal;
   await expect(dispatchBillingTransport({DB:db} as Env,context(),access,principal,{
     method:"POST",path:`billing/bill-drafts/${draft.id}/issue`,
     idempotencyKey:"denied",body:{expectedVersion:draft.version},
   })).rejects.toThrow("DENIED_BY_CENTER_ACL");
   expect(checkedCenter).toBe(center);
   expect((await drafts.getByCenter(draft.id,center)).status).toBe("DRAFT");
   expect((await db.prepare("SELECT COUNT(*) n FROM bill_items WHERE bill_id=?")
     .bind(draft.id).first<{n:number}>())?.n).toBe(0);
 });

 it("issues one immutable Bill with two Subscription line snapshots, receipt and audit",async()=>{
   const draft=await newDraft("a",10000);
   await addLine(draft.id,subIds[0]!,1,"b");
   const ready=await addLine(draft.id,subIds[1]!,2,"c");
   // Existing read authority only; no secondary PII grant or new identity route.
   const readChecks:Array<{permission:string;centerId:string|undefined}>=[];
   const readAccess={
     authorizeSurfaceEntry:async()=>{},
     authorize:(_p:AccessPrincipal,permission:string,scope:{centerId?:string})=>{
       readChecks.push({permission,centerId:scope.centerId});return Promise.resolve();
     },
   } as unknown as AccessService;
   const readPrincipal={userId:actor} as AccessPrincipal;
   const draftRead=await dispatchBillingTransport({DB:db} as Env,context(),readAccess,readPrincipal,{
     method:"GET",path:`billing/bill-drafts/${draft.id}`,resource:{centerId:center},
   });
   expect(draftRead?.status).toBe(200);
   expect(draftRead?.body).toMatchObject({data:{id:draft.id,linkedIdentity:{draftId:draft.id,billId:null,
     centerId:center,payerParentUserId:payer,draftVersion:ready.version,billVersion:null,
     payerDisplay:{state:"AVAILABLE",label:"Bill Issue Parent"},
     studentsTruncated:false}}});
   const linkedDraft=(draftRead?.body.data as {linkedIdentity?:BillLinkedRecord}).linkedIdentity;
   expect(linkedDraft?.students.map(s=>s.display.label).sort()).toEqual(["Issue Learner 0","Issue Learner 1"]);
   expect(readChecks).toEqual([{permission:"billing.view",centerId:center}]);
   const denied={authorizeSurfaceEntry:async()=>{},authorize:()=>Promise.reject(Error("DENIED_BILL_READ"))} as unknown as AccessService;
   await expect(dispatchBillingTransport({DB:db} as Env,context(),denied,readPrincipal,{
     method:"GET",path:`billing/bill-drafts/${draft.id}`,
   })).rejects.toThrow("DENIED_BILL_READ");
   await expect(dispatchBillingTransport({DB:db} as Env,context(),readAccess,readPrincipal,{
     method:"GET",path:`billing/bill-drafts/${draft.id}`,resource:{centerId:createCanonicalId<"center">()},
   })).rejects.toMatchObject({code:ErrorCode.InvalidInput});
   const first=await issuer.issue(context(),input(draft.id,ready.version,"d"));
   expect(first.draft).toMatchObject({status:"ISSUED",version:4,issuedBillId:first.bill.bill.id});
   expect(first.bill.paymentState).toBe("OPEN");
   expect(first.bill.items).toHaveLength(2);
   for(const subId of [subIds[0],subIds[1]]){
     const item=first.bill.items.find(x=>x.subscriptionId===subId);
     expect(item).toMatchObject({quantity:1,unitPriceMinor:price,discountAmountMinor:100000});
   }
   expect(first.bill.netAmountMinor).toBe(2*(price-100000)-10000);
   // Newly issued Subscription Bills are read-only in BO: Finance/VOID ownership
   // is NOT inherited from billing.manage, even when Manager owns this Center.
   const seen:Array<{permission:string;centerId:string|undefined}>=[];
   const access={
     authorizeSurfaceEntry:async()=>{},
     authorize:(_p:AccessPrincipal,permission:string,scope:{centerId?:string})=>{
       seen.push({permission,centerId:scope.centerId});return Promise.resolve();
     },
   } as unknown as AccessService;
   const principal={userId:actor} as AccessPrincipal;
   const readable=await dispatchBillingTransport({DB:db} as Env,context(),access,principal,{
     method:"GET",path:`billing/bills/${first.bill.bill.id}`,
   });
   expect(readable?.status).toBe(200);
   expect(readable?.body).toMatchObject({data:{linkedIdentity:{draftId:draft.id,billId:first.bill.bill.id,
     centerId:center,payerParentUserId:payer,draftVersion:first.draft.version,billVersion:first.bill.bill.version,
     payerDisplay:{state:"AVAILABLE",label:"Bill Issue Parent"},
     distinctStudentCount:2,studentsTruncated:false}}});
   await expect(dispatchBillingTransport({DB:db} as Env,context(),access,principal,{
     method:"GET",path:`billing/bills/${first.bill.bill.id}`,resource:{centerId:createCanonicalId<"center">()},
   })).rejects.toMatchObject({code:ErrorCode.InvalidInput});
   const linkedIssued=(readable?.body.data as {linkedIdentity?:BillLinkedRecord}).linkedIdentity;
   expect(linkedIssued?.students.map(s=>s.display.label).sort()).toEqual(["Issue Learner 0","Issue Learner 1"]);
   expect(seen.some(row=>row.permission==="billing.view"&&row.centerId===center)).toBe(true);
   await expect(dispatchBillingTransport({DB:db} as Env,context(),access,principal,{
     method:"POST",path:`billing/bills/${first.bill.bill.id}/transactions`,
     idempotencyKey:"payment-not-approved",body:{transactionKind:"PAYMENT",amountMinor:1000,
       occurredAt:stamp,method:"CASH"},
   })).rejects.toMatchObject({code:ErrorCode.AccessSurfaceDenied});
   await expect(dispatchBillingTransport({DB:db} as Env,context(),access,principal,{
     method:"POST",path:`billing/bills/${first.bill.bill.id}/void`,
     body:{expectedVersion:first.bill.bill.version,reason:"Must be HO"},
   })).rejects.toMatchObject({code:ErrorCode.AccessSurfaceDenied});
   expect(seen.filter(row=>row.permission==="billing.manage").every(row=>row.centerId===center)).toBe(true);
   expect((await db.prepare("SELECT COUNT(*) n FROM payment_transactions WHERE bill_id=?")
     .bind(first.bill.bill.id).first<{n:number}>())?.n).toBe(0);
   expect((await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='billing.bill_voided'")
     .bind(first.bill.bill.id).first<{n:number}>())?.n).toBe(0);
   const again=await issuer.issue(context(),input(draft.id,ready.version,"d"));
   expect(again.bill.bill.id).toBe(first.bill.bill.id);
   expect((await db.prepare("SELECT COUNT(*) n FROM bill_items WHERE bill_id=?")
     .bind(first.bill.bill.id).first<{n:number}>())?.n).toBe(2);
   expect((await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='billing.bill_issued'")
     .bind(first.bill.bill.id).first<{n:number}>())?.n).toBe(1);
   // A new idempotency key cannot re-Issue an already-issued Draft:
   // the correct refusal is stale-version, not a new financial mutation.
   await expect(issuer.issue(context(),input(draft.id,ready.version,"e")))
     .rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
   await expect(drafts.update(context(),draft.id,center,{
     expectedVersion:4,billDiscountMinor:0,dueOn:null,note:"mutate issued",actorUserId:actor,
   })).rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
 });
 it("also rejects BO Void of a legacy single-Sale Subscription Bill (PR #1981 parity)",async()=>{
   // Independent legacy Sale is not linked to bill_drafts. The BO Void rule
   // must protect it too when the two unmerged feature branches converge.
   const prior=await db.prepare(
     "SELECT student_profile_id,product_plan_id FROM subscriptions WHERE id=?"
   ).bind(subIds[0]).first<{student_profile_id:string;product_plan_id:string}>();
   if(!prior)throw Error("Missing Subscription fixture");
   const sale=await new BillingService(db,clock).createSale(context(),{
      centerId:center, // PAP-1350 immutable Sale Center
     payerParentUserId:payer,
     studentProfileId:parseCanonicalId<"student_profile">(prior.student_profile_id),
     pathProgramId:pathId,
     productPlanId:parseCanonicalId<"product_plan">(prior.product_plan_id),
     contractualStartsOn:"2026-11-05",deferActivation:true,
     itemDiscountMinor:0,billDiscountMinor:0,dueOn:"2026-11-20",
     createdByUserId:actor,idempotencyKeyHash:hash("r"),requestFingerprint:hash("s"),
   });
   expect((await db.prepare("SELECT COUNT(*) n FROM bill_drafts WHERE issued_bill_id=?")
     .bind(sale.bill.bill.id).first<{n:number}>())?.n).toBe(0);
   const access={
     authorizeSurfaceEntry:async()=>{},
     authorize:(_p:AccessPrincipal,permission:string)=>{
       expect(permission).toBe("billing.manage");
       return Promise.resolve();
     },
   } as unknown as AccessService;
   await expect(dispatchBillingTransport({DB:db} as Env,context(),access,
     {userId:actor} as AccessPrincipal,{
       method:"POST",path:`billing/bills/${sale.bill.bill.id}/void`,
       body:{expectedVersion:sale.bill.bill.version,reason:"BO should never Void Subscription Bills"},
     })).rejects.toMatchObject({code:ErrorCode.AccessSurfaceDenied});
   const summary=await new BillingService(db,clock).billSummary(sale.bill.bill.id);
   expect(summary.bill.voidedAt).toBeNull();
   expect((await db.prepare(
     "SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='billing.bill_voided'"
   ).bind(sale.bill.bill.id).first<{n:number}>())?.n).toBe(0);
 });
 it("PAP-1468 issues the exact negotiated Draft price without repricing or legacy bypass",async()=>{
   const draft=await newDraft("f");
   const ready=await addLine(draft.id,subIds[2]!,1,"g");
   const edited=await drafts.editLine(context(),draft.id,center,
     ready.items[0]!.id as CanonicalId<"bill_draft_item">,{
       expectedVersion:ready.version,unitPriceMinor:price-50000,discountAmountMinor:0,
       descriptionSnapshot:"Custom negotiated price",actorUserId:actor,
     });
   const before=await drafts.preflightIssue(draft.id,center);
   expect(before).toMatchObject({preflightPass:true,blockers:[],netAmountMinor:price-50000});
   const issued=await issuer.issue(context(),input(draft.id,edited.version,"h"));
   expect(issued.draft).toMatchObject({status:"ISSUED",issuedBillId:issued.bill.bill.id});
   expect(issued.bill.items).toMatchObject([{
     subscriptionId:subIds[2],quantity:1,unitPriceMinor:price-50000,
     discountAmountMinor:0,descriptionSnapshot:"Custom negotiated price",
   }]);
   expect(issued.bill.netAmountMinor).toBe(price-50000);
   expect((await db.prepare("SELECT COUNT(*) n FROM bill_issue_authorizations WHERE bill_id=? AND draft_id=?")
     .bind(issued.bill.bill.id,draft.id).first<{n:number}>())?.n).toBe(1);
   expect((await db.prepare("SELECT COUNT(*) n FROM command_receipts WHERE command_scope='billing.bill_draft.issue' AND idempotency_key_hash=?")
     .bind(hash("h")).first<{n:number}>())?.n).toBe(1);
   const replay=await issuer.issue(context(),input(draft.id,edited.version,"h"));
   expect(replay.bill.bill.id).toBe(issued.bill.bill.id);
 });
 it("PAP-1468 rejects forged Issue intent and legacy direct custom-price BillItem",async()=>{
   const draft=await newDraft("u");
   const forgedBill=createCanonicalId<"bill">();
   await db.prepare("INSERT INTO bills(id,payer_parent_user_id,currency,bill_discount_minor,due_on,campaign_reference,created_at,updated_at,version) VALUES(?,?,'VND',0,NULL,NULL,?,?,1)")
     .bind(forgedBill,payer,stamp,stamp).run();
   // Mismatched due date proves a random Bill cannot pose as a Draft Issue.
   await expect(db.prepare("INSERT INTO bill_issue_authorizations(id,draft_id,bill_id,center_id,actor_user_id,expected_draft_version,created_at) VALUES(?,?,?,?,?,?,?)")
     .bind(createCanonicalId<"bill_issue_authorization">(),draft.id,forgedBill,center,actor,draft.version,stamp).run())
     .rejects.toThrow(/BILL_ISSUE_AUTHORITY_INVALID/);
   expect((await db.prepare("SELECT COUNT(*) n FROM bill_issue_authorizations WHERE bill_id=?")
     .bind(forgedBill).first<{n:number}>())?.n).toBe(0);
   const source=await db.prepare("SELECT student_profile_id,product_plan_id FROM subscriptions WHERE id=?")
     .bind(subIds[4]).first<{student_profile_id:string;product_plan_id:string}>();
   if(!source)throw Error("Missing unbilled Subscription fixture");
   await expect(db.prepare("INSERT INTO bill_items(id,bill_id,product_plan_id,student_profile_id,subscription_id,quantity,unit_price_minor,discount_amount_minor,description_snapshot,created_at) VALUES(?,?,?,?,?,1,?,?,?,?)")
     .bind(createCanonicalId<"bill_item">(),forgedBill,source.product_plan_id,source.student_profile_id,
       subIds[4],price-50000,0,"direct forged discount",stamp).run())
     .rejects.toThrow(/BILLING_SALE_PLAN_STALE/);
   expect((await db.prepare("SELECT COUNT(*) n FROM bill_items WHERE bill_id=?")
     .bind(forgedBill).first<{n:number}>())?.n).toBe(0);
 });
 it("rejects stale Draft CAS and idempotency-key fingerprint collisions",async()=>{
   const draft=await newDraft("i");
   const ready=await addLine(draft.id,subIds[3]!,1,"j");
   await expect(issuer.issue(context(),input(draft.id,1,"k")))
     .rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
   expect((await drafts.getByCenter(draft.id,center)).version).toBe(ready.version);
   const first=await issuer.issue(context(),input(draft.id,ready.version,"l"));
   await expect(issuer.issue(context(),{
     ...input(draft.id,ready.version,"l"),requestFingerprint:hash("w"),
   })).rejects.toMatchObject({code:ErrorCode.BillingReplayConflict});
   expect((await db.prepare("SELECT COUNT(*) n FROM bill_items WHERE bill_id=?")
     .bind(first.bill.bill.id).first<{n:number}>())?.n).toBe(1);
 });
});
