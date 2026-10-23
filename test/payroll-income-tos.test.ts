import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ensureInitialCenter} from "../src/modules/center/application/bootstrap";
import {DailyPayrollService} from "../src/modules/workforce/application/daily-payroll-service";
import {PayrollAdjustmentService} from "../src/modules/workforce/application/payroll-adjustment-service";
import {PayrollSettlementService} from "../src/modules/workforce/application/payroll-settlement-service";
import {D1CenterRepository} from "../src/modules/center/infrastructure/d1/center-repository";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeTosLearningAsPrincipal} from "../src/transport/tos/tos-transport";

const db=env.DB,now="2026-10-20T00:00:00.000Z",ctx=()=>createRequestContext("development");
let center:CanonicalId<"center">,own:AccessPrincipal,other:AccessPrincipal,limited:AccessPrincipal,founder:AccessPrincipal;
let ownId:CanonicalId<"staff_member">,otherId:CanonicalId<"staff_member">,period:CanonicalId<"payroll_period">;
async function staff(access:AccessService,founder:AccessPrincipal,prefix:string,granted:boolean){
 const id=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">();
 await db.batch([
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,email,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
   .bind(id,prefix,prefix+userId.slice(-8)+"@pino.invalid",now,now),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
   .bind(userId,id,now,now),
 ]);
 const role=await access.createRole(ctx(),founder,{roleKey:prefix+userId.slice(-8),
  displayName:prefix,permissionKeys:granted?["payroll.income.view_own"]:["staff.profile.view_self"]});
 await access.assignRole(ctx(),founder,{userId,roleId:role,scopeType:"CENTER",scopeId:center});
 return {id,principal:{userId,staffMemberId:id,externalProvider:"local_password",
  externalSubject:"local-password:"+userId,email:prefix+userId.slice(-8)+"@pino.invalid"} satisfies AccessPrincipal};
}
const call=(principal:AccessPrincipal,method:string,body:Record<string,unknown>)=>
 executeTosLearningAsPrincipal(env,{method,path:"workforce/payroll/income",body},principal);
describe("PAP-809 TOS own-income fail-closed access",()=>{
 beforeAll(async()=>{
  const boot=await ensureFounderBootstrap(db,ctx(),"pap809-founder@pino.invalid");
  founder={userId:boot.founderUserId,staffMemberId:null,
   externalProvider:"local_password",externalSubject:"local-password:"+boot.founderUserId,
   email:boot.normalizedEmail};
  await ensurePermissionRegistry(db,ctx());
  const access=new AccessService(db);
  center=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  const a=await staff(access,founder,"pap809-own",true);
  const b=await staff(access,founder,"pap809-other",true);
  const c=await staff(access,founder,"pap809-denied",false);
  own=a.principal;ownId=a.id;other=b.principal;otherId=b.id;limited=c.principal;
  period=createCanonicalId<"payroll_period">();
  await db.prepare("INSERT INTO payroll_periods(id,center_id,name,start_date,end_date,status,version,created_idempotency_key,created_input_json,created_by_user_id,created_at)"+
   " VALUES(?,?,?,?,?,'ACTIVE',1,?,?,?,?)")
   .bind(period,center,"October","2026-10-01","2026-10-31",
    "pap809-test-01",'{"name":"October","startDate":"2026-10-01","endDate":"2026-10-31"}',
    founder.userId,now).run();
 });
 it("does not expose another staff identity or BO aggregates",async()=>{
  const a=await call(own,"GET",{centerId:center});
  expect(a.status).toBe(200);
  const data=(a.body as {data:{data:{periodId:string;amountMinor:number|null}[]}}).data.data;
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({periodId:period,status:"DRAFT",amountMinor:null,estimateAvailable:false,standardMinor:null,extraTimeMinor:null,adjustmentsMinor:null,paidMinutes:null});
  expect(JSON.stringify(a.body)).not.toContain(otherId);
  expect((await call(own,"GET",{centerId:center,staffMemberId:otherId})).status).toBe(400);
  expect((await call(other,"GET",{centerId:center,staffMemberId:ownId})).status).toBe(400);
  expect((await call(limited,"GET",{centerId:center})).status).toBe(403);
  expect((await call({...own,staffMemberId:null},"GET",{centerId:center})).status).toBe(403);
  expect((await call(own,"POST",{centerId:center})).status).toBe(400);
 });
 it("canonical own-day calculator rejects unlinked and unprivileged identities",async()=>{
  const daily=new DailyPayrollService(db,new AccessService(db));
  await expect(daily.getForOwnIncome({...own,staffMemberId:null},center,"2026-10-20"))
   .rejects.toMatchObject({httpStatus:403});
  await expect(daily.getForOwnIncome(limited,center,"2026-10-20"))
   .rejects.toMatchObject({httpStatus:403});
  await expect(daily.getForOwnIncome(own,center,"invalid-date"))
   .rejects.toMatchObject({httpStatus:400});
  await expect(daily.getForOwnIncome(own,createCanonicalId<"center">(),"2026-10-20"))
   .rejects.toMatchObject({httpStatus:403});
 });
 it("self-only adjustment ledger rejects unlinked and foreign access",async()=>{
  const adjustments=new PayrollAdjustmentService(db,new AccessService(db));
  await expect(adjustments.listForOwnIncome({...own,staffMemberId:null},center,period))
   .rejects.toMatchObject({httpStatus:403});
  await expect(adjustments.listForOwnIncome(limited,center,period))
   .rejects.toMatchObject({httpStatus:403});
  await expect(adjustments.listForOwnIncome(own,createCanonicalId<"center">(),period))
   .rejects.toMatchObject({httpStatus:403});
  expect(await adjustments.listForOwnIncome(own,center,period))
   .toMatchObject({adjustments:[],totalMinor:0});
 });
 it("projects a staff-only DRAFT adjustment without exposing another staff",async()=>{
  const adjustmentId=createCanonicalId<"payroll_adjustment">();
  await db.prepare("INSERT INTO payroll_period_staff_adjustments"+
   "(id,period_id,center_id,staff_member_id,amount_minor,reason,idempotency_key,created_by_user_id,created_at)"+
   " VALUES(?,?,?,?,?,?,?,?,?)")
   .bind(adjustmentId,period,center,ownId,12500,"Approved bonus","pap809-test-adjustment",own.userId,now).run();
  const result=await call(own,"GET",{centerId:center});
  const row=(result.body as {data:{data:{amountMinor:number|null;estimateAvailable:boolean;adjustmentsMinor:number|null}[]}}).data.data[0];
  expect(row).toMatchObject({amountMinor:12500,adjustmentsMinor:12500,estimateAvailable:true});
  const foreign=await call(other,"GET",{centerId:center});
  expect(JSON.stringify(foreign.body)).not.toContain("12500");
 });
 it("isolates simultaneous adjustment totals for different staff in one period",async()=>{
  await db.prepare("INSERT INTO payroll_period_staff_adjustments"+
   "(id,period_id,center_id,staff_member_id,amount_minor,reason,idempotency_key,created_by_user_id,created_at)"+
   " VALUES(?,?,?,?,?,?,?,?,?)")
   .bind(createCanonicalId<"payroll_adjustment">(),period,center,otherId,9800,
    "Separate staff bonus","pap809-test-other-bonus",other.userId,now).run();
  const a=await call(own,"GET",{centerId:center});
  const b=await call(other,"GET",{centerId:center});
  expect((a.body as {data:{data:{amountMinor:number}[]}}).data.data[0]!.amountMinor).toBe(12500);
  expect((b.body as {data:{data:{amountMinor:number}[]}}).data.data[0]!.amountMinor).toBe(9800);
  const bo=await new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,otherId);
  expect(bo.amountMinor).toBe(9800);
  expect(bo.adjustmentsMinor).toBe(9800);
 });
 it("matches BO settlement preview on identical adjustment-only fixtures",async()=>{
  const bo=new PayrollSettlementService(db,new AccessService(db));
  const preview=await bo.preview(ctx(),founder,center,period,ownId);
  const result=await call(own,"GET",{centerId:center});
  const row=(result.body as {data:{data:{amountMinor:number;adjustmentsMinor:number;standardMinor:number;extraTimeMinor:number}[]}}).data.data[0];
  expect(row).toMatchObject({amountMinor:preview.amountMinor,
   adjustmentsMinor:preview.adjustmentsMinor,extraTimeMinor:preview.extraTimeMinor,standardMinor:0});
 });
 it("treats an exactly zero DRAFT balance as a valid estimate",async()=>{
  await db.prepare("INSERT INTO payroll_period_staff_adjustments"+
   "(id,period_id,center_id,staff_member_id,amount_minor,reason,idempotency_key,created_by_user_id,created_at)"+
   " VALUES(?,?,?,?,?,?,?,?,?)")
   .bind(createCanonicalId<"payroll_adjustment">(),period,center,ownId,-12500,
    "Offsetting correction","pap809-test-zero",own.userId,now).run();
  const result=await call(own,"GET",{centerId:center});
  expect((result.body as {data:{data:{amountMinor:number|null;estimateAvailable:boolean}[]}}).data.data[0])
   .toMatchObject({amountMinor:0,estimateAvailable:true});
  const bo=await new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,ownId);
  expect(bo.amountMinor).toBe(0);
  expect(bo.adjustmentsMinor).toBe(0);
 });
 it("fails closed when draft adjustments would make payable earnings negative",async()=>{
  await db.prepare("INSERT INTO payroll_period_staff_adjustments"+
   "(id,period_id,center_id,staff_member_id,amount_minor,reason,idempotency_key,created_by_user_id,created_at)"+
   " VALUES(?,?,?,?,?,?,?,?,?)")
   .bind(createCanonicalId<"payroll_adjustment">(),period,center,ownId,-15000,
    "Correction reversal","pap809-test-negative",own.userId,now).run();
  const result=await call(own,"GET",{centerId:center});
  expect((result.body as {data:{data:{amountMinor:number|null;estimateAvailable:boolean}[]}}).data.data[0])
   .toMatchObject({amountMinor:null,estimateAvailable:false});
  await expect(new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,ownId))
   .rejects.toMatchObject({httpStatus:409});
 });
 it("fails closed on an unresolved assigned workday while BO preview warns",async()=>{
  const shift=createCanonicalId<"shift_template">(),assignment=createCanonicalId<"shift_assignment">();
  await db.prepare("INSERT INTO workforce_shift_templates("+
   "id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at)"+
   " VALUES(?,?,?,'Income test shift','18:00','21:00','ACTIVE',?,?)")
   .bind(shift,center,"pay809-"+shift.slice(-8),now,now).run();
  await db.prepare("INSERT INTO workforce_shift_assignments("+
   "id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,"+
   "effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,"+
   "coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,"+
   "cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)"+
   " VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
   .bind(assignment,otherId,center,"2026-10-20",shift,"2026-10-20T18:00","2026-10-20T21:00",
    JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:shift}),
    founder.userId,now,founder.userId,now,now,now).run();
  const result=await call(other,"GET",{centerId:center});
  expect((result.body as {data:{data:{amountMinor:number|null;estimateAvailable:boolean}[]}}).data.data[0])
   .toMatchObject({amountMinor:null,estimateAvailable:false});
  const preview=await new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,otherId);
  expect(preview.warnings.length).toBeGreaterThan(0);
 });
 it("reconciles a completed paid workday to BO preview",async()=>{
  const assignment=await db.prepare("SELECT id FROM workforce_shift_assignments WHERE staff_member_id=? AND center_id=?")
   .bind(otherId,center).first<{id:string}>();
  expect(assignment?.id).toBeTruthy();
  const session=createCanonicalId<"timekeeping_session">();
  await db.prepare("INSERT INTO workforce_timekeeping_sessions("+
   "id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at)"+
   " VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)")
   .bind(session,otherId,center,assignment!.id,"2026-10-20",
    "2026-10-20T18:00:00+07:00",now,now).run();
  await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,"+
   "close_mutation_id=?,updated_at=? WHERE id=?")
   .bind("2026-10-20T21:00:00+07:00",createCanonicalId<"payroll_test_mutation">(),now,session).run();
  await db.prepare("INSERT INTO workforce_staff_compensation_history("+
   "id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,"+
   "created_by_user_id,created_at,updated_by_user_id,updated_at)"+
   " VALUES(?,?,?,25000,'VND',NULL,1,?,?,?,?,?)")
   .bind(createCanonicalId<"staff_compensation">(),otherId,"2026-10-01",
    createCanonicalId<"payroll_test_mutation">(),founder.userId,now,founder.userId,now).run();
  const secondAssignment=createCanonicalId<"shift_assignment">();
  await db.prepare("INSERT INTO workforce_shift_assignments("+
   "id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,"+
   "effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,"+
   "coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,"+
   "cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)"+
   " SELECT ?,staff_member_id,center_id,'2026-10-21',shift_template_id,time_basis,coverage_mode,"+
   " '2026-10-21T18:00','2026-10-21T21:00',coverage_source_json,coverage_decided_by_user_id,"+
   " coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,NULL,"+
   " NULL,NULL,NULL,NULL,created_at,updated_at FROM workforce_shift_assignments WHERE id=?")
   .bind(secondAssignment,assignment!.id).run();
  const secondSession=createCanonicalId<"timekeeping_session">();
  await db.prepare("INSERT INTO workforce_timekeeping_sessions("+
   "id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at)"+
   " VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)")
   .bind(secondSession,otherId,center,secondAssignment,'2026-10-21',
    '2026-10-21T18:00:00+07:00',now,now).run();
  await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,"+
   "close_mutation_id=?,updated_at=? WHERE id=?")
   .bind('2026-10-21T20:00:00+07:00',createCanonicalId<"payroll_test_mutation">(),now,secondSession).run();
  const preview=await new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,otherId);
  const result=await call(other,"GET",{centerId:center});
  const row=(result.body as {data:{data:{amountMinor:number|null;standardMinor:number|null;paidMinutes:number|null;estimateAvailable:boolean}[]}}).data.data[0];
  expect(preview.warnings).toEqual([]);
  expect(row).toMatchObject({amountMinor:preview.amountMinor,
   standardMinor:preview.days.reduce((sum,day)=>sum+(day.amountMinor??0),0),
   paidMinutes:preview.days.reduce((sum,day)=>sum+(day.paidMinutes??0),0),estimateAvailable:true});
 });
 it("withholds a draft estimate while extra-time awaits BO decision",async()=>{
  const assignment=await db.prepare("SELECT id FROM workforce_shift_assignments WHERE staff_member_id=? AND work_date='2026-10-20'")
   .bind(otherId).first<{id:string}>();
  expect(assignment?.id).toBeTruthy();
  const previewBefore=await new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,otherId);
  await db.prepare("INSERT INTO payroll_extra_time_requests("+
   "id,center_id,staff_member_id,assignment_id,work_date,requested_start_at,requested_end_at,"+
   "reason,created_by_user_id,created_at,idempotency_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
   .bind(createCanonicalId<"payroll_extra_time_request">(),center,otherId,assignment!.id,"2026-10-20",
    "2026-10-20T11:00:00.000Z","2026-10-20T11:15:00.000Z",
    "Extra setup time awaiting manager decision",other.userId,now,"pap809-pending-extra").run();
  const previewAfter=await new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,otherId);
  expect(previewAfter.amountMinor).toBe(previewBefore.amountMinor);
  expect(previewAfter.warnings).toContain("EXTRA_TIME_PENDING:2026-10-20:1");
  const result=await call(other,"GET",{centerId:center});
  expect((result.body as {data:{data:{amountMinor:number|null;estimateAvailable:boolean}[]}}).data.data[0])
   .toMatchObject({amountMinor:null,estimateAvailable:false});
 });
 it("resumes matching BO income when pending extra-time is rejected",async()=>{
  const req=await db.prepare("SELECT id FROM payroll_extra_time_requests WHERE staff_member_id=? AND idempotency_key=?")
   .bind(otherId,"pap809-pending-extra").first<{id:string}>();
  expect(req?.id).toBeTruthy();
  await db.prepare("INSERT INTO payroll_extra_time_decisions("+
   "id,request_id,center_id,staff_member_id,work_date,decision,reason,idempotency_key,reviewed_by_user_id,reviewed_at)"+
   " VALUES(?,?,?,?,?,'REJECTED',?,?,?,?)")
   .bind(createCanonicalId<"payroll_extra_time_decision">(),req!.id,center,otherId,"2026-10-20",
    "Not eligible for paid overtime","pap809-rejected-extra",founder.userId,now).run();
  const preview=await new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,otherId);
  const result=await call(other,"GET",{centerId:center});
  expect((result.body as {data:{data:{amountMinor:number|null;extraTimeMinor:number|null;estimateAvailable:boolean}[]}}).data.data[0])
   .toMatchObject({amountMinor:preview.amountMinor,extraTimeMinor:0,estimateAvailable:true});
 });
 it("includes BO-approved extra time in the own income estimate",async()=>{
  const assignment=await db.prepare("SELECT id FROM workforce_shift_assignments WHERE staff_member_id=? AND work_date='2026-10-21'")
   .bind(otherId).first<{id:string}>();
  const rate=await db.prepare("SELECT id,amount_minor,version FROM workforce_staff_compensation_history WHERE staff_member_id=? ORDER BY effective_from DESC LIMIT 1")
   .bind(otherId).first<{id:string;amount_minor:number;version:number}>();
  expect(assignment?.id).toBeTruthy();expect(rate?.id).toBeTruthy();
  const request=createCanonicalId<"payroll_extra_time_request">();
  await db.prepare("INSERT INTO payroll_extra_time_requests("+
   "id,center_id,staff_member_id,assignment_id,work_date,requested_start_at,requested_end_at,reason,created_by_user_id,created_at,idempotency_key)"+
   " VALUES(?,?,?,?,?,?,?,?,?,?,?)")
   .bind(request,center,otherId,assignment!.id,"2026-10-21",
    "2026-10-21T11:00:00.000Z","2026-10-21T11:15:00.000Z",
    "Approved additional setup work",other.userId,now,"pap809-approved-request").run();
  await db.prepare("INSERT INTO payroll_extra_time_decisions("+
   "id,request_id,center_id,staff_member_id,work_date,decision,approved_start_at,approved_end_at,"+
   "approved_minutes,hourly_rate_minor,rate_entry_id,rate_version,amount_minor,source_fingerprint,reason,"+
   "idempotency_key,reviewed_by_user_id,reviewed_at) VALUES(?,?,?,?,?,'APPROVED',?,?,?,?,?,?,?,?,?,?,?,?)")
   .bind(createCanonicalId<"payroll_extra_time_decision">(),request,center,otherId,"2026-10-21",
    "2026-10-21T11:00:00.000Z","2026-10-21T11:15:00.000Z",
    15,rate!.amount_minor,rate!.id,rate!.version,6250,"a".repeat(64),
    "Manager approved actual setup work","pap809-approved-decision",founder.userId,now).run();
  const preview=await new PayrollSettlementService(db,new AccessService(db))
   .preview(ctx(),founder,center,period,otherId);
  const result=await call(other,"GET",{centerId:center});
  expect((result.body as {data:{data:{amountMinor:number|null;extraTimeMinor:number|null;estimateAvailable:boolean}[]}}).data.data[0])
   .toMatchObject({amountMinor:preview.amountMinor,extraTimeMinor:6250,estimateAvailable:true});
  expect(preview.extraTimeMinor).toBe(6250);
 });
 it("never projects an archived period without immutable settlement",async()=>{
  await db.prepare("UPDATE payroll_periods SET status='ARCHIVED' WHERE id=? AND center_id=?")
   .bind(period,center).run();
  const result=await call(own,"GET",{centerId:center});
  expect((result.body as {data:{data:{status:string;amountMinor:number|null;estimateAvailable:boolean}[]}}).data.data[0])
   .toMatchObject({status:"ARCHIVED_UNAVAILABLE",amountMinor:null,estimateAvailable:false});
 });
 it("rejects pagination abuse and foreign center",async()=>{
  expect((await call(own,"GET",{centerId:center,limit:999})).status).toBe(400);
  expect((await call(own,"GET",{centerId:center,staffMemberId:ownId})).status).toBe(400);
  expect((await call(own,"GET",{centerId:center,includeAggregate:true})).status).toBe(400);
  expect((await call(own,"GET",{centerId:center,offset:-1})).status).toBe(400);
  expect((await call(own,"GET",{centerId:createCanonicalId<"center">()})).status).toBe(403);
 });
});
