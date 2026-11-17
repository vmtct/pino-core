import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";
import type { DailyPayrollRow, DailyPayrollPage } from "../src/modules/workforce/application/daily-payroll-service";

type Resp={status:number;body:unknown};
const db=env.DB;
const now="2026-10-20T00:00:00.000Z";
const day="2026-10-20";
let founder:AccessPrincipal,reader:AccessPrincipal,outsider:AccessPrincipal,managerOnly:AccessPrincipal;
let centerId:CanonicalId<"center">,otherCenterId:CanonicalId<"center">;
let staffId:CanonicalId<"staff_member">,staffOther:CanonicalId<"staff_member">;
let sessionId:CanonicalId<"timekeeping_session">;
const path="workforce/payroll/daily";
const detail=(staff:string,date=day)=>path+"/"+staff+"/"+date;
async function call(p:AccessPrincipal,method:string,url=path,body?:unknown,key?:string):Promise<Resp>{
 return executeBoAccessAsPrincipal(env,{method,path:url,body,...(key===undefined?{}:{idempotencyKey:key})},p);
}
function data<T>(resp:Resp):T{return (resp.body as {data:T}).data}
const timestamp=(clock:string)=>day+"T"+clock+":00+07:00";
async function staff(label:string):Promise<CanonicalId<"staff_member">>{
 const id=createCanonicalId<"staff_member">();
 await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
   .bind(id,label,now,now).run();
 return id;
}
async function assignment(worker:string,start="18:00",end="21:00",targetCenter=centerId):Promise<string>{
 const shift=createCanonicalId<"shift_template">(),id=createCanonicalId<"shift_assignment">();
 await db.prepare("INSERT INTO workforce_shift_templates"+
  "(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at)"+
  " VALUES(?,?,?,'Payroll test',?,?,'ACTIVE',?,?)")
  .bind(shift,targetCenter,"pay801-"+shift.slice(-8),start,end,now,now).run();
 await db.prepare("INSERT INTO workforce_shift_assignments"+
  "(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,"+
  "effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,"+
  "coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,"+
  "cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)"+
  " VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
  .bind(id,worker,targetCenter,day,shift,day+"T"+start,day+"T"+end,
   JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:shift}),founder.userId,now,founder.userId,now,now,now).run();
 return id;
}
async function attendance(worker:string,shift:string,checkIn="18:01",checkOut="20:59",targetCenter=centerId){
 const id=createCanonicalId<"timekeeping_session">();
 await db.prepare("INSERT INTO workforce_timekeeping_sessions"+
  "(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,"+
  "created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)")
  .bind(id,worker,targetCenter,shift,day,timestamp(checkIn),now,now).run();
 await db.prepare("UPDATE workforce_timekeeping_sessions"+
  " SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=?")
  .bind(timestamp(checkOut),createCanonicalId<"workforce_mutation">(),now,id).run();
 return id;
}
async function rate(worker:string,date:string,amount:number){
 const id=createCanonicalId<"staff_compensation">();
 await db.prepare("INSERT INTO workforce_staff_compensation_history"+
  "(id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,"+
  "created_by_user_id,created_at,updated_by_user_id,updated_at)"+
  " VALUES(?,?,?,?,'VND',NULL,1,?,?,?,?,?)")
  .bind(id,worker,date,amount,id,founder.userId,now,founder.userId,now).run();
 return id;
}
async function createUser(email:string,permissions:string[]):Promise<AccessPrincipal>{
 const id=createCanonicalId<"access_user">();
 await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)"+
  " VALUES(?,NULL,'active',?,?)").bind(id,now,now).run();
 const access=new AccessService(db), ctx=createRequestContext("development");
 const roleId=await access.createRole(ctx,founder,{
  roleKey:"payroll801-"+id.slice(-8),displayName:"Payroll 801 role",permissionKeys:permissions,
 });
 await access.assignRole(ctx,founder,{userId:id,roleId,scopeType:"CENTER",scopeId:centerId});
 return {userId:id,staffMemberId:null,externalProvider:"local_password",
  externalSubject:"local-password:"+id,email};
}
async function read():Promise<DailyPayrollRow>{
 const r=await call(founder,"GET",detail(staffId)+"?centerId="+centerId);
 expect(r.status).toBe(200);
 return data<DailyPayrollRow>(r);
}
async function writeOverride(row:DailyPayrollRow,minutes:number,amount:number,key:string,reason="Approved manual adjustment"){
 return call(founder,"POST",detail(staffId)+"/overrides",{
  centerId,paidMinutes:minutes,amountMinor:amount,reason,expectedVersion:row.overrideVersion,
  expectedBaseFingerprint:row.sourceFingerprint,
 },key);
}
describe("PAP-801 private BO Daily Payroll D1 ledger",()=>{
 beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"pap801-founder@pino.invalid");
  founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",
    externalSubject:"local-password:"+bootstrap.founderUserId,email:bootstrap.normalizedEmail};
  await ensurePermissionRegistry(db,createRequestContext("development"));
  centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  otherCenterId=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at)"+
    " VALUES(?,'pay801-other','Payroll other','Asia/Ho_Chi_Minh','active',?,?)")
    .bind(otherCenterId,now,now).run();
  reader=await createUser("payroll-reader@pino.invalid",["team.bo.access","payroll.daily.view"]);
  outsider=await createUser("payroll-outside@pino.invalid",["team.bo.access"]);
  managerOnly=await createUser("payroll-manageonly@pino.invalid",["team.bo.access","payroll.daily.manage"]);
  staffId=await staff("Payroll staff A");
  staffOther=await staff("Payroll staff B");
  const shift=await assignment(staffId);
  sessionId=await attendance(staffId,shift);
  await rate(staffId,"2026-10-01",25_000);
  const shiftB=await assignment(staffOther,"18:00","19:00");
  await attendance(staffOther,shiftB,"18:00","19:00");
  await rate(staffOther,"2026-01-01",30_000);
 });
 it("fails closed for unauthorized salary reads, writes and foreign center",async()=>{
  expect((await call(outsider,"GET",detail(staffId)+"?centerId="+centerId)).status).toBe(403);
  expect((await call(reader,"GET",detail(staffId)+"?centerId="+centerId)).status).toBe(200);
  const row=await read();
  const input={centerId,paidMinutes:150,amountMinor:62_500,reason:"Payroll manager changed pay",
    expectedVersion:row.overrideVersion,expectedBaseFingerprint:row.sourceFingerprint};
  expect((await call(reader,"POST",detail(staffId)+"/overrides",input,"readonly-801")).status).toBe(403);
  expect((await call(managerOnly,"POST",detail(staffId)+"/overrides",input,"manageonly-801")).status).toBe(403);
  expect((await call(reader,"GET",detail(staffId)+"?centerId="+otherCenterId)).status).toBe(403);
  expect((await call(reader,"GET",path+"?centerId="+otherCenterId+"&startDate="+day+"&endDate="+day)).status).toBe(403);
 });
 it("returns authorized base projection and deterministic sensitive-read audit",async()=>{
  const row=await read();
  expect(row).toHaveProperty("staffLegalFullName",null);
  expect(row).not.toHaveProperty("createdAt");
  expect(row).toMatchObject({
   base:{status:"READY",paidMinutes:150,amountMinor:62_500},
   effective:{status:"READY",paidMinutes:150,amountMinor:62_500},
   override:null,overrideVersion:0,overrideStale:false,
  });
  expect(row.sourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
  expect(row.source.attendance[0]).toMatchObject({sessionId,recordedCheckInAt:timestamp("18:01"),
    effectiveCheckInAt:timestamp("18:01"),recordedCheckOutAt:timestamp("20:59")});
  expect(row.source.coverage[0]).toMatchObject({coverageMode:"FULL_SHIFT",
    startLocal:day+"T18:00",endLocal:day+"T21:00"});
  const audit=await db.prepare("SELECT count(*) total FROM audit_events WHERE action='PAYROLL_DAILY_VIEWED'")
    .first<{total:number}>();
  expect(audit!.total).toBeGreaterThan(0);
 });
 it("lists staff×date rows without salary data from other Centers; validates date windows",async()=>{
  const result=await call(reader,"GET",path+"?centerId="+centerId+"&startDate="+day+"&endDate="+day+"&limit=1");
  expect(result.status).toBe(200);
  const page=data<DailyPayrollPage>(result);
  expect(page.total).toBe(2);expect(page.data).toHaveLength(1);expect(page.nextOffset).toBe(1);
  expect(page.data[0]).toHaveProperty("staffLegalFullName",null);
  expect((await call(reader,"GET",path+"?centerId="+centerId+"&startDate=2026-09-01&endDate=2026-10-20")).status).toBe(400);
  expect((await call(reader,"GET",path+"?centerId="+centerId+"&startDate=2026-02-30&endDate="+day)).status).toBe(400);
  expect((await call(reader,"GET",detail(createCanonicalId<"staff_member">())+"?centerId="+centerId)).status).toBe(404);
 });
 it("creates version-1 override atomically with audit and never rewrites Timekeeping",async()=>{
  const before=await db.prepare("SELECT check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?")
    .bind(sessionId).first();
  const row=await read();
  const result=await writeOverride(row,165,68_750,"pap801-set-a1");
  expect(result.status).toBe(201);
  const after=data<DailyPayrollRow>(result);
  expect(after).not.toHaveProperty("staffLegalFullName");
  expect(after).toMatchObject({
   overrideVersion:1,overrideStale:false,
   effective:{status:"READY",paidMinutes:165,amountMinor:68_750},
   base:{paidMinutes:150,amountMinor:62_500},
   override:{version:1,reason:"Approved manual adjustment"},
  });
  expect(await db.prepare("SELECT check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?")
    .bind(sessionId).first()).toEqual(before);
  const audits=(await db.prepare("SELECT payload_json FROM audit_events WHERE action='PAYROLL_DAILY_OVERRIDE_ADDED'")
    .all<{payload_json:string}>()).results;
  expect(audits).toHaveLength(1);
  expect(audits[0]!.payload_json).not.toContain("68750");
  expect(audits[0]!.payload_json).not.toContain("Approved manual adjustment");
 });
 it("retries create safely; rejects payload mismatch and stale version",async()=>{
  const row=await read();expect(row.overrideVersion).toBe(1);
  const prior:DailyPayrollRow={...row,overrideVersion:0};
  const replay=await writeOverride(prior,165,68_750,"pap801-set-a1");
  expect(replay.status).toBe(201);expect(data<DailyPayrollRow>(replay).overrideVersion).toBe(1);
  expect((await writeOverride(prior,160,66_667,"pap801-set-a1")).status).toBe(409);
  expect((await writeOverride(prior,165,68_750,"pap801-stale-a1")).status).toBe(409);
  const count=await db.prepare("SELECT count(*) total FROM payroll_daily_override_events WHERE staff_member_id=?")
    .bind(staffId).first<{total:number}>();
  expect(count!.total).toBe(1);
 });
 it("detects stale override after rate change, and replaces with new audited version",async()=>{
  await rate(staffId,day,30_000);
  const stale=await read();
  expect(stale).toMatchObject({
   overrideStale:true,overrideVersion:1,
   effective:{status:"RECONCILIATION_REQUIRED",paidMinutes:null,amountMinor:null},
   base:{status:"READY",paidMinutes:150,amountMinor:75_000},
  });
  expect((await writeOverride({...stale,sourceFingerprint:"a".repeat(64)},165,82_500,"pap801-old-fingerprint")).status).toBe(409);
  const replaced=await writeOverride(stale,165,82_500,"pap801-version2");
  expect(replaced.status).toBe(201);
  expect(data<DailyPayrollRow>(replaced)).toMatchObject({
   overrideVersion:2,overrideStale:false,effective:{status:"READY",paidMinutes:165,amountMinor:82_500},
  });
 });
 it("locks finalized staff×day at DB boundary but not a separate draft employee",async()=>{
  const period=await call(founder,"POST","workforce/payroll/periods",
    {centerId,name:"PAP801 lock fixture",startDate:day,endDate:day},"pap801-fixture-period");
  expect(period.status).toBe(201);
  const periodId=data<{id:string}>(period).id,settlementId=createCanonicalId<"payroll_settlement">();
  await db.prepare("INSERT INTO payroll_staff_settlements("+
    "id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,"+
    "snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,"+
    "finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(settlementId,periodId,centerId,staffId,1,day,day,JSON.stringify({days:[{workDate:day,status:"READY",amountMinor:75000}],
      adjustments:[],adjustmentsMinor:0,amountMinor:75000}),75000,"a".repeat(64),"[]",
      "pap801-fixture-finalize",founder.userId,now).run();
  await db.prepare("INSERT INTO payroll_daily_edit_locks(center_id,staff_member_id,work_date,settlement_id,locked_at)"+
    " VALUES(?,?,?,?,?)").bind(centerId,staffId,day,settlementId,now).run();
  const locked=await read();
  expect((await writeOverride(locked,150,75_000,"pap801-locked")).status).toBe(409);
  await expect(db.prepare("UPDATE payroll_daily_override_events SET paid_minutes=1 WHERE staff_member_id=?")
    .bind(staffId).run()).rejects.toThrow();
  await expect(db.prepare("DELETE FROM payroll_daily_override_events WHERE staff_member_id=?")
    .bind(staffId).run()).rejects.toThrow();
  const second=await call(founder,"GET",detail(staffOther)+"?centerId="+centerId);
  const row=data<DailyPayrollRow>(second);expect(row.base.status).toBe("READY");
  const result=await call(founder,"POST",detail(staffOther)+"/overrides",{
   centerId,paidMinutes:60,amountMinor:30_000,reason:"Other staff remains editable",
   expectedVersion:0,expectedBaseFingerprint:row.sourceFingerprint,
  },"pap801-other-draft");
  expect(result.status).toBe(201);
 });
});
