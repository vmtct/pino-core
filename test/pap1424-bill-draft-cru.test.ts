import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {BillDraftService} from "../src/modules/billing/application/bill-draft-service";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {dispatchBillingTransport} from "../src/transport/bo/billing-transport";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";

const db=env.DB,actor=createCanonicalId<"access_user">(),center=createCanonicalId<"center">(),
  otherCenter=createCanonicalId<"center">(),payer=createCanonicalId<"parent_user">(),otherParent=createCanonicalId<"parent_user">();
const stamp="2026-11-04T02:00:00.000Z",context=()=>createRequestContext("development");
const service=new BillDraftService(db,()=>new Date(stamp)),hash=(x:string)=>x.repeat(64);
let draftId:CanonicalId<"bill_draft">;
beforeAll(async()=>{
 await db.batch([
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,stamp,stamp),
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','ACTIVE',?,?)")
   .bind(center,"pap1424-draft-a-"+center.slice(0,8),"Bill Draft A",stamp,stamp),
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','ACTIVE',?,?)")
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
});