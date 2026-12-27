import {dispatchBillingTransport} from "../src/transport/bo/billing-transport";
import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {BillingService} from "../src/modules/billing/application/billing-service";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {StudentProfileService} from "../src/modules/identity/application/student-profile-service";
import {PathProgramService} from "../src/modules/catalog/application/path-program-service";
import {canonicalParentFixtureStatements} from "./helpers/canonical-person-actor-fixtures";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import type {ProductPlan} from "../src/modules/billing/domain/billing";
const db=env.DB,at="2024-01-01T05:00:00.000Z",clock=()=>new Date(at),ctx=()=>createRequestContext("development");
const actor=createCanonicalId<"access_user">(),center=createCanonicalId<"center">(),parent=createCanonicalId<"parent_user">();
let student:CanonicalId<"student_profile">,path:CanonicalId<"path_program">,plan:ProductPlan;
const billing=new BillingService(db,clock);
const counts=async()=>Promise.all(["subscriptions","bills","bill_items","service_unit_movements","audit_events","command_receipts","payment_transactions"].map(async table=>Number((await db.prepare("SELECT count(*) AS n FROM "+table).first<{n:number}>())?.n)));

beforeAll(async()=>{
  await db.batch([db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(actor,at,at),...canonicalParentFixtureStatements(db,{parentUserId:parent,fullName:"PAP3087 Synthetic Parent",createdAt:at}).statements]);
  student=(await new StudentProfileService(db,clock).create(ctx(),{displayName:"PAP3087 Synthetic Student",birthYear:2018,birthMonth:null,birthDay:null,birthPrecision:"YEAR_ONLY"})).id;
  path=(await new PathProgramService(db,clock).create(ctx(),{code:"pap3087-activation-path",displayName:"PAP3087 Synthetic Path"})).id;
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(center,"pap3087-activation-center","PAP3087 Synthetic Center",at,at).run();
  await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at,assigned_by_user_id,version) VALUES(?,?,'INTAKE',?,?,?,1)").bind(student,center,"PAP3087-LOCAL",at,actor).run();
  await db.prepare("INSERT INTO guardian_relationships(id,student_id,parent_user_id,relationship_type,is_primary_guardian,status,effective_from,created_at,updated_at,version) VALUES(?,?,?,'PARENT',0,'ACTIVE',?,?,?,1)").bind(createCanonicalId<"guardian_relationship">(),student,parent,at,at,at).run();
  plan=(await billing.listProductPlans()).find(x=>x.cadence===2&&x.termWeeks===12)!;
});
const payload=()=>({
  scope:"HISTORY_ONLY",centerId:center,payerParentUserId:parent,total:3000000,
  lines:[{studentProfileId:student,pathProgramId:path,productPlanId:plan.id,planVersion:plan.version,
    start:"2025-01-01",end:"2025-03-31",sessions:24,gross:plan.listPriceMinor,net:3000000,label:"Historical 12W"}],
  payments:[{source:"a".repeat(32),amount:1000000,day:"2024-12-28",method:"Cash"},
    {source:"b".repeat(32),amount:2000000,day:"2025-01-15",method:"UNKNOWN"}]
});
const call=(body:ReturnType<typeof payload>,idempotencyKey:string,founder=true,environment="staging")=>{
 const operator={...createRequestContext(environment),actor:{actorType:"user" as const,actorId:actor,subject:"qa"}};
 const access={authorizeSurfaceEntry:()=>Promise.resolve(),authorizeSurface:()=>Promise.resolve(),
  authorize:()=>Promise.resolve(),hasFounderCenterAuthority:()=>Promise.resolve(founder)} as unknown as AccessService;
 return dispatchBillingTransport(env,operator,access,{userId:actor} as AccessPrincipal,
   {method:"POST",path:"billing/historical-bills",body,resource:{centerId:center},idempotencyKey});
};
describe("PAP-3087 historical billing",()=>{
 it("archives without activation, preserves receipts, rejects duplicate sources atomically",async()=>{
  const input=payload(),key=createCanonicalId();
  const result=await call(input,key);
  const {billId}=result!.body.data as {billId:CanonicalId<"bill">};
  expect(await call(input,key)).toMatchObject({status:200,body:{data:{billId,replayed:true}}});
  const summary=await billing.billSummary(billId);
  expect(summary.balanceMinor).toBe(0);
  expect(summary.transactions.map(t=>t.occurredAt).sort()).toEqual(["2024-12-28","2025-01-15"]);
  const sub=summary.items[0]!.subscriptionId;
  expect(await db.prepare("SELECT lifecycle,activated_at,purchased_sessions FROM subscriptions WHERE id=?").bind(sub).first())
   .toEqual({lifecycle:"DRAFT",activated_at:null,purchased_sessions:24});
  await expect(db.prepare("UPDATE subscriptions SET contractual_ends_on='2099-01-01' WHERE id=?").bind(sub).run()).rejects.toThrow();
  const before=await counts();
  const other=payload();
  other.payments[0]!.source="c".repeat(32);
  await expect(call(other,createCanonicalId())).rejects.toMatchObject({httpStatus:409});
  expect(await counts()).toEqual(before);
 });
 it("rejects non-Founder, production, future dates and inconsistent receipts before writing",async()=>{
  const before=await counts();
  await expect(call(payload(),createCanonicalId(),false)).rejects.toMatchObject({httpStatus:403});
  await expect(call(payload(),createCanonicalId(),true,"production")).rejects.toMatchObject({httpStatus:403});
  const future=payload();
  future.lines[0]!.end="2099-01-01";
  await expect(call(future,createCanonicalId())).rejects.toMatchObject({httpStatus:400});
  await expect(call({...payload(),total:1},createCanonicalId())).rejects.toMatchObject({httpStatus:400});
  expect(await counts()).toEqual(before);
 });
});