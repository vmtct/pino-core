import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import type { SettlementPreview } from "../src/modules/workforce/application/payroll-settlement-service";

const db=env.DB;
const now="2026-10-20T00:00:00.000Z",day="2026-10-20";
let founder:AccessPrincipal,reader:AccessPrincipal,outsider:AccessPrincipal;
let centerId="",periodId="",staffA="",staffB="",staffC="";
const base=()=> "workforce/payroll/periods/"+periodId;
const previewPath=(staff:string)=>base()+"/staff/"+staff+"/preview?centerId="+centerId;
const finalizePath=(staff:string)=>base()+"/staff/"+staff+"/finalize";
type Resp={status:number;body:unknown};
function call(principal:AccessPrincipal,method:string,path:string,body?:unknown,key?:string):Promise<Resp>{
  return executeBoAccessAsPrincipal(env,{method,path,body,...(key===undefined?{}:{idempotencyKey:key})},principal);
}
function data<T>(r:Resp):T{return (r.body as {data:T}).data;}
async function createStaff(label:string){
  const id=createCanonicalId<"staff_member">();
  await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at)"+
    " VALUES(?,?,'active',?,?)").bind(id,label,now,now).run();
  return id;
}
async function recordWork(staffId:string,checkOut:boolean,earlyStart=false){
  const shift=createCanonicalId<"shift_template">(),assignment=createCanonicalId<"shift_assignment">();
  await db.prepare("INSERT INTO workforce_shift_templates("+
    "id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at)"+
    " VALUES(?,?,?,'Settlement shift','18:00','21:00','ACTIVE',?,?)")
    .bind(shift,centerId,"pay807-"+shift.slice(-8),now,now).run();
  await db.prepare("INSERT INTO workforce_shift_assignments("+
    "id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,"+
    "effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,"+
    "coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,"+
    "cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)"+
    " VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
    .bind(assignment,staffId,centerId,day,shift,day+"T18:00",day+"T21:00",
      JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:shift}),
      founder.userId,now,founder.userId,now,now,now).run();
  const session=createCanonicalId<"timekeeping_session">();
  await db.prepare("INSERT INTO workforce_timekeeping_sessions("+
    "id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,"+
    "created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)")
    .bind(session,staffId,centerId,assignment,day,day+(earlyStart?"T17:45:00+07:00":"T18:00:00+07:00"),now,now).run();
  if(checkOut)
    await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,"+
      "close_mutation_id=?,updated_at=? WHERE id=?")
      .bind(day+"T21:00:00+07:00",createCanonicalId<"payroll_test_mutation">(),now,session).run();
  await db.prepare("INSERT INTO workforce_staff_compensation_history("+
    "id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,"+
    "created_by_user_id,created_at,updated_by_user_id,updated_at)"+
    " VALUES(?,?,?,25000,'VND',NULL,1,?,?,?,?,?)")
    .bind(createCanonicalId<"staff_compensation">(),staffId,"2026-10-01",
      createCanonicalId<"payroll_test_mutation">(),founder.userId,now,founder.userId,now).run();
}
async function scopedUser(permissions:string[]):Promise<AccessPrincipal>{
  const id=createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)"+
    " VALUES(?,NULL,'active',?,?)").bind(id,now,now).run();
  const access=new AccessService(db),ctx=createRequestContext("development");
  const role=await access.createRole(ctx,founder,{
    roleKey:"payroll807-"+id.slice(-8),displayName:"Payroll 807 scoped",
    permissionKeys:permissions
  });
  await access.assignRole(ctx,founder,{userId:id,roleId:parseCanonicalId<"access_role">(role),scopeType:"CENTER",scopeId:centerId as CanonicalId<"center">});
  return {userId:id,staffMemberId:null,externalProvider:"local_password",
    externalSubject:"local-password:"+id,email:"pay807-"+id.slice(-8)+"@pino.invalid"};
}


describe("PAP-805 BO period staff rollup page",()=>{
 beforeAll(async()=>{
  const boot=await ensureFounderBootstrap(db,createRequestContext("development"),"pay805-founder@pino.invalid");
  founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",
   externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
  await ensurePermissionRegistry(db,createRequestContext("development"));
  centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  reader=await scopedUser(["team.bo.access","payroll.period.view","payroll.daily.view","payroll.settlement.view"]);
  outsider=await scopedUser(["team.bo.access"]);
  const created=await call(founder,"POST","workforce/payroll/periods",
   {centerId,name:"PAP805 Inclusive Oct 20",startDate:day,endDate:day},"period-805-create");
  expect(created.status).toBe(201);periodId=data<{id:string}>(created).id;
 });
 const url=(suffix="")=>base()+"/staff-rollup?centerId="+centerId+suffix;
 type Page={rows:Array<{staffMemberId:string;status:string;amountMinor:number|null;
  provisionalAmountMinor:number|null;preview:SettlementPreview|null;settlementId:string|null;hasTimekeepingEvidence:boolean}>;
  totalStaffCount:number;nextOffset:number|null;totalsScope:string;
  pageTotals:{draftMinor:number;pendingCount:number;finalizedMinor:number;paidMinor:number};
  periodTotals:{draftMinor:number;pendingCount:number;paidMinor:number;finalizedMinor:number;knownMinor:number;hasPending:boolean}};
 it("denies unauthorized read, validates pagination and handles empty period",async()=>{
  expect((await call(outsider,"GET",url())).status).toBe(403);
  expect((await call(reader,"GET",url("&centerId="+centerId))).status).toBe(400);
  expect((await call(reader,"GET",url("&centerId="+createCanonicalId<"center">()))).status).toBe(400);
  expect((await call(reader,"GET",url("&limit=0"))).status).toBe(400);
  expect((await call(reader,"GET",url("&limit=51"))).status).toBe(400);
  expect((await call(reader,"GET",url("&offset=-1"))).status).toBe(400);
  expect((await call(reader,"GET",url("&offset=1.3"))).status).toBe(400);
  const empty=await call(reader,"GET",url());
  expect(empty.status).toBe(200);
  expect(data<Page>(empty)).toHaveProperty("financialCapabilities",{centerId,canManageSettlement:false,canReviewExtraTime:false});
  const founderPage=await call(founder,"GET",url());
  expect(founderPage.status).toBe(200);
  expect(data<Page>(founderPage)).toHaveProperty("financialCapabilities",{centerId,canManageSettlement:true,canReviewExtraTime:true});
  expect(data<Page>(empty)).toMatchObject({totalStaffCount:0,rows:[],totalsScope:"FULL_PERIOD",
   pageTotals:{draftMinor:0,finalizedMinor:0,paidMinor:0,pendingCount:0}});
 });
 it("deduplicates staff, distinguishes pending projection, and pages by canonical ID",async()=>{
  staffA=await createStaff("PAP805 settled later");
  staffB=await createStaff("PAP805 pending");
  staffC=await createStaff("PAP805 only adjustment");
  await recordWork(staffA,true);
  await recordWork(staffB,false);
  const a=await call(founder,"POST",base()+"/staff/"+staffC+"/adjustments",
   {centerId,amountMinor:2000,reason:"Adjustment-only award"},"pap805-only-adjustment");
  expect(a.status).toBe(201);
  const paged=data<Page>(await call(reader,"GET",url("&limit=1")));
  expect(paged.totalStaffCount).toBe(3);
  expect(paged).toMatchObject({staffWithWorkEvidenceCount:2});
  expect(paged.rows[0]).toHaveProperty("staffName",null);
  expect(paged.rows).toHaveLength(1);
  expect(paged.nextOffset).toBe(1);
  expect(paged.totalsScope).toBe("FULL_PERIOD");
  expect(paged.periodTotals).toMatchObject({draftMinor:77000,pendingCount:1,knownMinor:77000,hasPending:true});
  expect(paged.pageTotals.draftMinor).toBeLessThanOrEqual(75000);
  const all=data<Page>(await call(reader,"GET",url("&limit=10")));
  expect(all.totalStaffCount).toBe(3);
  expect(all.nextOffset).toBeNull();
  const byStaff=new Map(all.rows.map(x=>[x.staffMemberId,x]));
  expect(byStaff.get(staffA)).toMatchObject({status:"DRAFT",amountMinor:75000});
  expect(byStaff.get(staffB)).toMatchObject({status:"PENDING",amountMinor:null});
  expect(byStaff.get(staffC)).toMatchObject({status:"DRAFT",amountMinor:2000});
  expect(byStaff.get(staffA)?.hasTimekeepingEvidence).toBe(true);
  expect(byStaff.get(staffB)?.hasTimekeepingEvidence).toBe(true); // OPEN session, missing checkout
  expect(byStaff.get(staffC)?.hasTimekeepingEvidence).toBe(false); // adjustment-only
  expect(all.pageTotals).toMatchObject({draftMinor:77000,pendingCount:1});
  expect(all.rows.map(x=>x.staffMemberId)).toEqual(all.rows.map(x=>x.staffMemberId).sort());
 });
 it("preserves finalized and paid snapshots, updates only live draft without changing locked totals",async()=>{
  const source=data<SettlementPreview>(await call(founder,"GET",previewPath(staffA)));
  expect((await call(founder,"POST",finalizePath(staffA),
   {centerId,expectedFingerprint:source.sourceFingerprint,acknowledgedWarnings:[]},
   "pap805-finalize-a")).status).toBe(201);
  const locked=data<Page>(await call(founder,"GET",url("&limit=10")));
  expect(locked.rows.find(x=>x.staffMemberId===staffA)).toMatchObject({status:"FINALIZED",amountMinor:75000});
  expect(locked.pageTotals.finalizedMinor).toBe(75000);
  expect(locked.periodTotals).toMatchObject({finalizedMinor:75000,draftMinor:2000,knownMinor:77000});
  expect((await call(founder,"POST",base()+"/staff/"+staffC+"/adjustments",
   {centerId,amountMinor:3000,reason:"Additional bonus"},"pap805-second-award")).status).toBe(201);
  const refreshed=data<Page>(await call(founder,"GET",url("&limit=10")));
  expect(refreshed.rows.find(x=>x.staffMemberId===staffC)).toMatchObject({status:"DRAFT",amountMinor:5000});
  expect(refreshed.rows.find(x=>x.staffMemberId===staffA)).toMatchObject({status:"FINALIZED",amountMinor:75000});
  expect(refreshed.pageTotals.finalizedMinor).toBe(75000);
  const settlementId=locked.rows.find(x=>x.staffMemberId===staffA)!.settlementId;
  expect(settlementId).toBeTruthy();
  const paid=await call(founder,"POST","workforce/payroll/settlements/"+settlementId+"/paid",
   {centerId,paymentDate:day,paymentReference:"bank-receipt-pap805"},"pap805-paid-a");
  expect(paid.status).toBe(201);
  const after=data<Page>(await call(founder,"GET",url("&limit=10")));
  expect(after.rows.find(x=>x.staffMemberId===staffA)).toMatchObject({status:"PAID",amountMinor:75000});
  expect(after.pageTotals.paidMinor).toBe(75000);
  expect(after.pageTotals.finalizedMinor).toBe(0);
  expect(after.periodTotals).toMatchObject({paidMinor:75000,finalizedMinor:0,draftMinor:5000,knownMinor:80000});
  const finalPage=data<Page>(await call(founder,"GET",url("&limit=1&offset=2")));
  expect(finalPage.rows).toHaveLength(1);
  expect(finalPage.periodTotals).toEqual(after.periodTotals);
 });
});

describe("PAP-805 period boundary and archived financial truth", () => {
 it("excludes staff whose only assignment is outside inclusive Pay Period dates",async()=>{
  const worker=await createStaff("Out of period only");
  const template=await db.prepare("SELECT id FROM workforce_shift_templates WHERE center_id=? LIMIT 1")
   .bind(centerId).first<{id:string}>();
  expect(template?.id).toBeTruthy();
  await db.prepare("INSERT INTO workforce_shift_assignments("+
   "id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,"+
   "effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,"+
   "coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,"+
   "cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)"+
   " VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
   .bind(createCanonicalId<"shift_assignment">(),worker,centerId,"2026-10-21",template!.id,
    "2026-10-21T18:00","2026-10-21T21:00",JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:template!.id}),
    founder.userId,now,founder.userId,now,now,now).run();
  const page=data<{rows:Array<{staffMemberId:string}>;totalStaffCount:number}>(
   await call(reader,"GET",base()+"/staff-rollup?centerId="+centerId+"&limit=20"));
  expect(page.totalStaffCount).toBe(3);
  expect(page.rows.some(x=>x.staffMemberId===worker)).toBe(false);
 });
 it("recomputes a live Draft after a dated compensation rate change without rewriting paid Staff",async()=>{
  const worker=await createStaff("PAP805 dated rate");
  await recordWork(worker,true);
  const url=base()+"/staff-rollup?centerId="+centerId+"&limit=20";
  const before=data<{rows:Array<{staffMemberId:string;amountMinor:number|null}>;
   periodTotals:{knownMinor:number}}>(await call(founder,"GET",url));
  expect(before.rows.find(x=>x.staffMemberId===worker)?.amountMinor).toBe(75000);
  await db.prepare("INSERT INTO workforce_staff_compensation_history("+
    "id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,"+
    "created_by_user_id,created_at,updated_by_user_id,updated_at)"+
    " VALUES(?,?,?,50000,'VND',NULL,2,?,?,?,?,?)")
    .bind(createCanonicalId<"staff_compensation">(),worker,day,
      createCanonicalId<"payroll_test_mutation">(),founder.userId,now,founder.userId,now).run();
  const after=data<{rows:Array<{staffMemberId:string;amountMinor:number|null;status:string}>;
   periodTotals:{knownMinor:number}}>(await call(founder,"GET",url));
  expect(after.rows.find(x=>x.staffMemberId===worker)).toMatchObject({status:"DRAFT",amountMinor:150000});
  expect(after.rows.find(x=>x.staffMemberId===staffA)).toMatchObject({status:"PAID",amountMinor:75000});
  expect(after.periodTotals.knownMinor).toBe(before.periodTotals.knownMinor+75000);
 }); it("preserves paid truth while treating unsnapshotted archived drafts as unavailable",async()=>{
  await db.prepare("UPDATE payroll_periods SET status='ARCHIVED' WHERE id=?").bind(periodId).run();
  const result=data<{rows:Array<{staffMemberId:string;status:string;amountMinor:number|null}>;
   periodTotals:{paidMinor:number;draftMinor:number;hasUnavailable:boolean;archivedUnavailableCount:number};
   period:{status:string}}> (await call(reader,"GET",base()+"/staff-rollup?centerId="+centerId+"&limit=20"));
  expect(result.period.status).toBe("ARCHIVED");
  expect(result.rows.find(x=>x.staffMemberId===staffA)).toMatchObject({status:"PAID",amountMinor:75000});
  expect(result.rows.find(x=>x.staffMemberId===staffC)).toMatchObject({status:"ARCHIVED_UNAVAILABLE",amountMinor:null});
  expect(result.periodTotals).toMatchObject({paidMinor:75000,draftMinor:0,hasUnavailable:true});
 });

 it("distinguishes assigned-only PTE from genuine unassigned OPEN Timekeeping",async()=>{
  const assigned=await createStaff("PAP1032 shift only no checkin");
  const template=await db.prepare("SELECT id FROM workforce_shift_templates WHERE center_id=? LIMIT 1")
   .bind(centerId).first<{id:string}>();
  expect(template?.id).toBeTruthy();
  await db.prepare("INSERT INTO workforce_shift_assignments("+
   "id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,"+
   "effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,"+
   "coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,"+
   "cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)"+
   " VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
   .bind(createCanonicalId<"shift_assignment">(),assigned,centerId,day,template!.id,
    day+"T18:00",day+"T21:00",JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:template!.id}),
    founder.userId,now,founder.userId,now,now,now).run();
  const direct=await createStaff("PAP1032 unassigned real clock");
  await db.prepare("INSERT INTO workforce_timekeeping_sessions("+
   "id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,"+
   "created_at,updated_at) VALUES(?,?,?,NULL,?,'OPEN',?,NULL,NULL,?,?)")
   .bind(createCanonicalId<"timekeeping_session">(),direct,centerId,day,day+"T18:10:00+07:00",now,now).run();
  const page=data<{rows:Array<{staffMemberId:string;hasTimekeepingEvidence:boolean}>}>(
   await call(reader,"GET",base()+"/staff-rollup?centerId="+centerId+"&limit=20"));
  expect(page.rows.find(x=>x.staffMemberId===assigned)).toMatchObject({hasTimekeepingEvidence:false});
  expect(page.rows.find(x=>x.staffMemberId===direct)).toMatchObject({hasTimekeepingEvidence:true});
 });
});

describe("PAP-2012 selected staff income history",()=>{
 it("returns the selected immutable paid snapshot and excludes other staff",async()=>{
  const path=base()+"/staff/"+staffA+"/income-history?centerId="+centerId;
  const res=await call(reader,"GET",path);
  expect(res.status).toBe(200);
  const p=data<{centerId:string;staffMemberId:string;anchorPeriodId:string;current:{staff:{staffMemberId:string;status:string;amountMinor:number;preview:SettlementPreview}};rows:Array<{staff:{staffMemberId:string}}> }>(res);
  expect(p).toMatchObject({centerId,staffMemberId:staffA,anchorPeriodId:periodId,current:{staff:{staffMemberId:staffA,status:"PAID",amountMinor:75000}}});
  expect(p.current.staff.preview.staffMemberId).toBe(staffA);
  expect(p).toHaveProperty("financialCapabilities",{centerId,canManageSettlement:false,canReviewExtraTime:false});
  const founderResponse=await call(founder,"GET",path);
  expect(founderResponse.status).toBe(200);
  expect(data<unknown>(founderResponse)).toHaveProperty("financialCapabilities",{centerId,canManageSettlement:true,canReviewExtraTime:true});
  expect(p.rows.every(r=>r.staff.staffMemberId===staffA)).toBe(true);
  expect((await call(outsider,"GET",path)).status).toBe(403);
  expect((await call(reader,"GET",path+"&centerId="+centerId)).status).toBe(400);
  expect((await call(reader,"GET",path+"&limit=11")).status).toBe(400);
  expect((await call(reader,"GET",base()+"/staff/"+createCanonicalId<"staff_member">()+"/income-history?centerId="+centerId)).status).toBe(404);
 });
});
