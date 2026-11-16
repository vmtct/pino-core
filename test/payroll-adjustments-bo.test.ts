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
let centerId="",periodId="",staffA="",staffB="";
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

describe("PAP-806 immutable payroll adjustments",()=>{
 beforeAll(async()=>{
  const boot=await ensureFounderBootstrap(db,createRequestContext("development"),"pay806-founder@pino.invalid");
  founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",
    externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
  await ensurePermissionRegistry(db,createRequestContext("development"));
  centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  reader=await scopedUser(["team.bo.access","payroll.period.view","payroll.daily.view","payroll.settlement.view"]);
  outsider=await scopedUser(["team.bo.access"]);
  staffA=await createStaff("Adjustment Staff A");
  staffB=await createStaff("Adjustment Staff B");
  await recordWork(staffA,true);
  const r=await call(founder,"POST","workforce/payroll/periods",
    {centerId,name:"PAP806 One Day",startDate:day,endDate:day},"period-806-create");
  expect(r.status).toBe(201);periodId=data<{id:string}>(r).id;
 });
 const path=(staff:string)=>base()+"/staff/"+staff+"/adjustments";
 const payload=(amountMinor:number,reason="Year-end bonus",other:Record<string,unknown>={})=>
   ({centerId,amountMinor,reason,...other});
 it("enforces authorization, validates amounts, replays exact request and audits once",async()=>{
  expect((await call(outsider,"GET",path(staffA)+"?centerId="+centerId)).status).toBe(403);
  expect((await call(reader,"GET",path(staffA)+"?centerId="+centerId)).status).toBe(200);
  expect((await call(reader,"POST",path(staffA),payload(1000),"reader-806")).status).toBe(403);
  const nonFounder=await scopedUser(["team.bo.access","payroll.period.view","payroll.settlement.view","payroll.settlement.manage"]);
  expect((await call(nonFounder,"POST",path(staffA),payload(1000),"nonfounder-806")).status).toBe(403);
  expect((await call(founder,"POST",path(staffA),payload(0),"zero-806")).status).toBe(400);
  expect((await call(founder,"POST",path(staffA),payload(1000,"No"),"short-806")).status).toBe(400);
  expect((await call(founder,"POST",path(staffA),payload(1000.1),"float-806")).status).toBe(400);
  const first=await call(founder,"POST",path(staffA),payload(10000),"bonus-first-806");
  expect(first.status).toBe(201);
  expect((await call(founder,"POST",path(staffA),payload(10000),"bonus-first-806")).status).toBe(201);
  expect((await call(founder,"POST",path(staffA),payload(15000),"bonus-first-806")).status).toBe(409);
  const listing=await call(reader,"GET",path(staffA)+"?centerId="+centerId);
  expect(data<{totalMinor:number;adjustments:unknown[]}>(listing)).toMatchObject({totalMinor:10000});
  expect(data<{adjustments:unknown[]}>(listing).adjustments).toHaveLength(1);
  const audit=await db.prepare("SELECT count(*) n FROM audit_events WHERE action='PAYROLL_ADJUSTMENT_ADDED'")
    .first<{n:number}>();
  expect(audit?.n).toBe(1);
 });
 it("includes bonus, reversal, negative adjustment and snapshot fingerprint, including adjustment-only Staff",async()=>{
  const prior=data<SettlementPreview>(await call(founder,"GET",previewPath(staffA)));
  expect(prior.amountMinor).toBe(85000);
  const first=data<{id:string}>(await call(founder,"GET",path(staffA)+"?centerId="+centerId));
  void first;
  const listing=data<{adjustments:Array<{id:string;amountMinor:number}>}>(await call(founder,"GET",path(staffA)+"?centerId="+centerId));
  const original=listing.adjustments[0]!;
  const reversal=await call(founder,"POST",path(staffA),payload(-10000,"Reverse bonus",{reversesAdjustmentId:original.id}),"reverse-806-01");
  expect(reversal.status).toBe(201);
  expect((await call(founder,"POST",path(staffA),payload(-10000,"Duplicate reversal",{reversesAdjustmentId:original.id}),"reverse-806-02")).status).toBe(409);
  expect((await call(founder,"POST",path(staffA),payload(4000,"Bad reversal",{reversesAdjustmentId:original.id}),"reverse-806-bad")).status).toBe(409);
  expect((await call(founder,"POST",path(staffA),payload(-5000,"Equipment deduction"),"deduction-806")).status).toBe(201);
  const after=data<SettlementPreview>(await call(founder,"GET",previewPath(staffA)));
  expect(after.adjustmentsMinor).toBe(-5000);
  expect(after.amountMinor).toBe(70000);
  expect(after.sourceFingerprint).not.toBe(prior.sourceFingerprint);
  expect((await call(founder,"POST",finalizePath(staffA),
    {centerId,expectedFingerprint:prior.sourceFingerprint,acknowledgedWarnings:[]},"stale-806-finalize")).status).toBe(409);
  expect((await call(founder,"POST",path(staffB),payload(2000,"Special award"),"only-adjustment-806")).status).toBe(201);
  const only=data<SettlementPreview>(await call(founder,"GET",previewPath(staffB)));
  expect(only.days).toHaveLength(0);
  expect(only.amountMinor).toBe(2000);
  const agg=data<{eligibleStaffCount:number}>(await call(founder,"GET",base()+"/settlements?centerId="+centerId));
  expect(agg.eligibleStaffCount).toBe(2);
  expect((await call(founder,"POST",finalizePath(staffA),
   {centerId,expectedFingerprint:after.sourceFingerprint,acknowledgedWarnings:[]},"finalize-806-a")).status).toBe(201);
  expect((await call(founder,"POST",path(staffA),payload(100,"Late bonus"),"late-806")).status).toBe(409);
  await expect(db.prepare("UPDATE payroll_period_staff_adjustments SET amount_minor=1 WHERE id=?")
    .bind(original.id).run()).rejects.toThrow(/PAYROLL_ADJUSTMENT_IMMUTABLE/);
  await expect(db.prepare("DELETE FROM payroll_period_staff_adjustments WHERE id=?")
    .bind(original.id).run()).rejects.toThrow(/PAYROLL_ADJUSTMENT_IMMUTABLE/);
  const b=data<SettlementPreview>(await call(founder,"GET",previewPath(staffB)));
  expect((await call(founder,"POST",finalizePath(staffB),
    {centerId,expectedFingerprint:b.sourceFingerprint,acknowledgedWarnings:[]},"finalize-806-b")).status).toBe(201);
 });
 it("rejects stale settlement snapshot at database insertion even if a concurrent adjustment slips in",async()=>{
  const worker=await createStaff("Adjustment race worker");
  expect((await call(founder,"POST",path(worker),payload(3000,"Original bonus"),"race-first-806")).status).toBe(201);
  const old=data<SettlementPreview>(await call(founder,"GET",previewPath(worker)));
  expect((await call(founder,"POST",path(worker),payload(1000,"Second bonus"),"race-second-806")).status).toBe(201);
  // Insert the stale preview directly, emulating an append after preview but before finalize's atomic batch.
  const insert=db.prepare("INSERT INTO payroll_staff_settlements("+
    "id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,"+
    "snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,"+
    "finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(createCanonicalId<"payroll_staff_settlement">(),periodId,centerId,worker,old.periodVersion,
      old.periodStartDate,old.periodEndDate,JSON.stringify(old),old.amountMinor,old.sourceFingerprint,
      "[]","race-stale-proof-806",founder.userId,now);
  await expect(insert.run()).rejects.toThrow(/PAYROLL_ADJUSTMENT_STALE_AT_FINALIZE/);
  const current=data<SettlementPreview>(await call(founder,"GET",previewPath(worker)));
  expect(current.amountMinor).toBe(4000);
  expect(current.sourceFingerprint).not.toBe(old.sourceFingerprint);
  const tryForged=async(snapshot:SettlementPreview,amount:number)=>{
    const row=db.prepare("INSERT INTO payroll_staff_settlements("+
      "id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,"+
      "snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,"+
      "finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(createCanonicalId<"payroll_staff_settlement">(),periodId,centerId,worker,current.periodVersion,
        current.periodStartDate,current.periodEndDate,JSON.stringify(snapshot),amount,current.sourceFingerprint,
        "[]","race-forged-"+createCanonicalId<"payroll_test_mutation">(),founder.userId,now);
    await expect(row.run()).rejects.toThrow(/PAYROLL_ADJUSTMENT_STALE_AT_FINALIZE/);
  };
  const duplicate: SettlementPreview={...current,adjustments:[current.adjustments[0]!,current.adjustments[0]!]};
  await tryForged(duplicate,current.amountMinor);
  const tampered: SettlementPreview={...current,amountMinor:current.amountMinor+1000};
  await tryForged(tampered,current.amountMinor+1000);
  await tryForged(current,current.amountMinor+1000);
  const settled=await call(founder,"POST",finalizePath(worker),
    {centerId,expectedFingerprint:current.sourceFingerprint,acknowledgedWarnings:[]},"race-fresh-finalize-806");
  expect(settled.status).toBe(201);
  expect(data<{amountMinor:number}>(settled).amountMinor).toBe(4000);
  expect((await call(founder,"POST",path(worker),payload(1000,"Forbidden post-finalize"),"race-post-806")).status).toBe(409);
 });});