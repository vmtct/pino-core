import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {BillDraftService} from "../src/modules/billing/application/bill-draft-service";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchBillingTransport} from "../src/transport/bo/billing-transport";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";

const db=env.DB,actor=createCanonicalId<"access_user">(),center=createCanonicalId<"center">(),
  otherCenter=createCanonicalId<"center">(),payer=createCanonicalId<"parent_user">(),otherParent=createCanonicalId<"parent_user">();
const stamp="2026-11-04T02:00:00.000Z",context=()=>createRequestContext("development");
const service=new BillDraftService(db,()=>new Date(stamp)),hash=(x:string)=>x.charCodeAt(0).toString(16).padStart(2,"0").repeat(32);
let draftId:CanonicalId<"bill_draft">;
beforeAll(async()=>{
 await db.batch([
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,stamp,stamp),
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
   .bind(center,"pap1424-draft-a-"+center.slice(0,8),"Bill Draft A",stamp,stamp),
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
   .bind(otherCenter,"pap1424-draft-b-"+otherCenter.slice(0,8),"Bill Draft B",stamp,stamp),
  db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'Payer','ACTIVE',?,?,1)")
   .bind(payer,stamp,stamp),
  db.prepare("INSERT INTO parent_users(id,display_name,status,created_at,updated_at,version) VALUES(?,'Other','ACTIVE',?,?,1)")
   .bind(otherParent,stamp,stamp),
 ]);
});
const input=()=>({centerId:center,payerParentUserId:payer,billDiscountMinor:0,dueOn:"2026-11-20",
 note:"Payer-first",actorUserId:actor,idempotencyKeyHash:hash("a"),requestFingerprint:hash("b")});
describe("PAP-1424 / PLT-BILL-HO Draft CRU",()=>{
 it("creates a Draft without creating a receivable and replays exactly once",async()=>{
  const one=await service.create(context(),input());draftId=one.id;
  expect(one).toMatchObject({centerId:center,status:"DRAFT",currency:"VND",items:[],version:1});
  expect((await service.create(context(),input())).id).toBe(draftId);
  expect((await db.prepare("SELECT COUNT(*) n FROM bill_drafts WHERE idempotency_key_hash=?").bind(hash("a")).first<{n:number}>())?.n).toBe(1);
  expect((await db.prepare("SELECT COUNT(*) n FROM bills WHERE id=?").bind(draftId).first<{n:number}>())?.n).toBe(0);
 });
 it("rejects fingerprint reuse and never exposes a Draft outside its Center",async()=>{
  await expect(service.create(context(),{...input(),requestFingerprint:hash("c")})).rejects.toMatchObject({code:ErrorCode.BillingReplayConflict});
  await expect(service.getByCenter(draftId,otherCenter)).rejects.toMatchObject({code:ErrorCode.NotFound});
  expect((await service.listByCenter(center)).some(x=>x.id===draftId)).toBe(true);
  expect((await service.listByCenter(otherCenter)).some(x=>x.id===draftId)).toBe(false);
 });
 it("performs CAS editing with one audit and no changes for stale update",async()=>{
  const update={expectedVersion:1,billDiscountMinor:10000,dueOn:null,note:"Edited",actorUserId:actor};
  const edited=await service.update(context(),draftId,center,update);
  expect(edited).toMatchObject({version:2,dueOn:null,billDiscountMinor:10000,note:"Edited"});
  const before=(await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='billing.bill_draft_updated'").bind(draftId).first<{n:number}>())?.n;
  await expect(service.update(context(),draftId,center,update)).rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
  expect((await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action='billing.bill_draft_updated'").bind(draftId).first<{n:number}>())?.n).toBe(before);
 });
 it("rejects inactive/unknown payer and malformed due date before a write",async()=>{
  await expect(service.create(context(),{...input(),payerParentUserId:createCanonicalId<"parent_user">(),idempotencyKeyHash:hash("d")}))
   .rejects.toMatchObject({code:ErrorCode.BillingPayerStudentMismatch});
  await expect(service.create(context(),{...input(),dueOn:"2026-02-30",idempotencyKeyHash:hash("e")}))
   .rejects.toMatchObject({code:ErrorCode.InvalidInput});
  expect((await db.prepare("SELECT COUNT(*) n FROM bill_drafts WHERE idempotency_key_hash IN (?,?)").bind(hash("d"),hash("e")).first<{n:number}>())?.n).toBe(0);
 });
it("adds, edits and removes Subscription lines atomically with Draft CAS and one replay",async()=>{
  const students=new StudentProfileService(db,()=>new Date(stamp));
  const paths=new PathProgramService(db,()=>new Date(stamp));
  const student=(await students.create(context(),{
    displayName:"PAP1424 Draft Learner",birthYear:2019,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY",
  })).id;
  const path=(await paths.create(context(),{
    code:"bill-draft-"+center.slice(0,6),displayName:"Bill Draft Course",
  })).id;
  const plan=(await db.prepare("SELECT id FROM product_plans WHERE cadence=2 AND term_weeks=12 AND enabled=1")
    .first<{id:string}>())!.id;
  const sub=createCanonicalId<"subscription">();
  await db.batch([
    db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)")
      .bind(createCanonicalId<"guardian_relationship">(),student,payer,"2026-01-01T00:00:00.000Z",stamp,stamp),
    db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)")
      .bind(student,center,"PAP-1424-fixture",stamp,actor),
    db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,contractual_starts_on,contractual_ends_on,weekly_session_commitment,commercial_reference,product_plan_id,term_weeks,activation_requires_placement,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?,?,?,?,1)")
      .bind(sub,student,path,"2026-11-05","2026-11-05","2027-01-28",2,"draft:"+sub,plan,12,1,stamp,stamp),
  ]);
  const added=await service.addLine(context(),draftId,center,{
    subscriptionId:sub,expectedVersion:2,unitPriceMinor:3900000,discountAmountMinor:100000,
    descriptionSnapshot:"12-week Art",actorUserId:actor,idempotencyKeyHash:hash("g"),requestFingerprint:hash("h"),
  });
  expect(added).toMatchObject({status:"DRAFT",version:3,items:[{
    subscriptionId:sub,quantity:1,unitPriceMinor:3900000,discountAmountMinor:100000,
  }]});
  // A positive preflight only validates eligible snapshot; it cannot Issue a Bill.
  const fresh=await service.preflightIssue(draftId,center);
  expect(fresh).toMatchObject({preflightPass:true,blockers:[],lineCount:1,
    subtotalMinor:3800000,billDiscountMinor:10000,netAmountMinor:3790000});
  expect((await service.getByCenter(draftId,center)).version).toBe(3);
  const line=added.items[0]!;
  expect((await service.addLine(context(),draftId,center,{
    subscriptionId:sub,expectedVersion:2,unitPriceMinor:3900000,discountAmountMinor:100000,
    descriptionSnapshot:"12-week Art",actorUserId:actor,idempotencyKeyHash:hash("g"),requestFingerprint:hash("h"),
  })).items[0]?.id).toBe(line.id);
  await expect(service.addLine(context(),draftId,center,{
    subscriptionId:sub,expectedVersion:3,unitPriceMinor:3900000,discountAmountMinor:0,
    descriptionSnapshot:"different",actorUserId:actor,idempotencyKeyHash:hash("g"),requestFingerprint:hash("i"),
  })).rejects.toMatchObject({code:ErrorCode.BillingReplayConflict});
  const updated=await service.editLine(context(),draftId,center,
    line.id as CanonicalId<"bill_draft_item">,{
      expectedVersion:3,unitPriceMinor:3850000,discountAmountMinor:100000,
      descriptionSnapshot:"Edited discount",actorUserId:actor,
    });
  expect(updated).toMatchObject({version:4,items:[{unitPriceMinor:3850000,descriptionSnapshot:"Edited discount"}]});
  // Current 0091 immutable BillItem guard rejects custom unit price at Issue.
  // Do not silently reprice or claim completed atomic Issue.
  // PAP-1468: negotiated Draft transaction price is accepted for 0167-scoped
  // Issue provenance, not silently normalized to ProductPlan list price.
  const custom=await service.preflightIssue(draftId,center);
  expect(custom.preflightPass).toBe(true);
  expect(custom.blockers).toEqual([]);
  expect(custom.subtotalMinor).toBe(3750000);
  await expect(service.editLine(context(),draftId,center,line.id as CanonicalId<"bill_draft_item">,{
    expectedVersion:3,unitPriceMinor:0,discountAmountMinor:0,descriptionSnapshot:"stale",actorUserId:actor,
  })).rejects.toMatchObject({code:ErrorCode.BillingStaleVersion});
  const removed=await service.removeLine(context(),draftId,center,
    line.id as CanonicalId<"bill_draft_item">,{expectedVersion:4,actorUserId:actor});
  expect(removed).toMatchObject({version:5,items:[]});
  const empty=await service.preflightIssue(draftId,center);
  expect(empty).toMatchObject({preflightPass:false,lineCount:0});
  expect(empty.blockers).toContain("DRAFT_EMPTY");
  expect(empty.blockers).toContain("DRAFT_TOTAL_INVALID");
  await expect(service.preflightIssue(draftId,otherCenter)).rejects.toMatchObject({code:ErrorCode.NotFound});
  expect((await db.prepare("SELECT COUNT(*) n FROM bills WHERE id=?").bind(draftId).first<{n:number}>())?.n).toBe(0);
  for(const action of ["billing.bill_draft_line_added","billing.bill_draft_line_updated","billing.bill_draft_line_removed"])
    expect((await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=? AND action=?")
      .bind(draftId,action).first<{n:number}>())?.n).toBe(1);
  const otherDraft=await service.create(context(),{
    centerId:otherCenter,payerParentUserId:payer,billDiscountMinor:0,dueOn:null,note:"wrong Center",
    actorUserId:actor,idempotencyKeyHash:hash("j"),requestFingerprint:hash("k"),
  });
  await expect(service.addLine(context(),otherDraft.id,otherCenter,{
    subscriptionId:sub,expectedVersion:1,unitPriceMinor:3900000,discountAmountMinor:0,
    descriptionSnapshot:"Cross Center",actorUserId:actor,idempotencyKeyHash:hash("l"),requestFingerprint:hash("m"),
  })).rejects.toMatchObject({code:ErrorCode.BillingPayerStudentMismatch});
  expect((await service.getByCenter(otherDraft.id,otherCenter)).version).toBe(1);
  const wrongParentDraft=await service.create(context(),{
    centerId:center,payerParentUserId:otherParent,billDiscountMinor:0,dueOn:null,note:"wrong guardian",
    actorUserId:actor,idempotencyKeyHash:hash("n"),requestFingerprint:hash("o"),
  });
  await expect(service.addLine(context(),wrongParentDraft.id,center,{
    subscriptionId:sub,expectedVersion:1,unitPriceMinor:3900000,discountAmountMinor:0,
    descriptionSnapshot:"Wrong Parent",actorUserId:actor,idempotencyKeyHash:hash("p"),requestFingerprint:hash("q"),
  })).rejects.toMatchObject({code:ErrorCode.BillingPayerStudentMismatch});
  expect((await service.getByCenter(wrongParentDraft.id,center)).version).toBe(1);
 });
});
it("PAP-1424 BO blocks unauthorized Draft creation at Center boundary",async()=>{
 const principal={userId:actor} as AccessPrincipal;
 let scope:string|null=null;
 const access={
  authorizeSurfaceEntry:async()=>{},
  authorize:(_p:AccessPrincipal,permission:string,resource:{centerId?:string})=>{
    scope=String(resource.centerId??"");
    expect(permission).toBe("billing.manage");
    return Promise.reject(new Error("DENIED_BY_CENTER_ACL"));
  },
 } as unknown as AccessService;
 await expect(dispatchBillingTransport({DB:db} as Env,context(),access,principal,{
  method:"POST",path:"billing/bill-drafts",idempotencyKey:"denied",body:{
   centerId:center,payerParentUserId:payer,billDiscountMinor:0,dueOn:null,note:"Blocked",
  },
 })).rejects.toThrow("DENIED_BY_CENTER_ACL");
 expect(scope).toBe(center);
 // Preview is gated through the same Center-specific billing.manage privilege.
 await expect(dispatchBillingTransport({DB:db} as Env,context(),access,principal,{
  method:"GET",path:`billing/bill-drafts/${draftId}/issue-preview`,
 })).rejects.toThrow("DENIED_BY_CENTER_ACL");
 expect(scope).toBe(center);
});