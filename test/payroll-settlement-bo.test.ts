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
import { StaffExtraTimeRequestService } from "../src/modules/workforce/application/staff-extra-time-service";
import { PayrollSettlementService,type SettlementPreview,type Settlement } from "../src/modules/workforce/application/payroll-settlement-service";
import { PayrollSourceReadSet } from "../src/modules/workforce/application/payroll-adjustment-source-read-set";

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
async function recordWork(staffId:string,checkOut:boolean,earlyStart=false,workDate=day,includeRate=true){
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
    .bind(assignment,staffId,centerId,workDate,shift,workDate+"T18:00",workDate+"T21:00",
      JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:shift}),
      founder.userId,now,founder.userId,now,now,now).run();
  const session=createCanonicalId<"timekeeping_session">();
  await db.prepare("INSERT INTO workforce_timekeeping_sessions("+
    "id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,"+
    "created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)")
    .bind(session,staffId,centerId,assignment,workDate,workDate+(earlyStart?"T17:45:00+07:00":"T18:00:00+07:00"),now,now).run();
  if(checkOut)
    await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,"+
      "close_mutation_id=?,updated_at=? WHERE id=?")
      .bind(workDate+"T21:00:00+07:00",createCanonicalId<"payroll_test_mutation">(),now,session).run();
  if(includeRate)await db.prepare("INSERT INTO workforce_staff_compensation_history("+
    "id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,"+
    "created_by_user_id,created_at,updated_by_user_id,updated_at)"+
    " VALUES(?,?,?,25000,'VND',NULL,1,?,?,?,?,?)")
    .bind(createCanonicalId<"staff_compensation">(),staffId,"2026-10-01",
      createCanonicalId<"payroll_test_mutation">(),founder.userId,now,founder.userId,now).run();
}
async function scopedUser(permissions:string[],staffMemberId:CanonicalId<"staff_member">|null=null):Promise<AccessPrincipal>{
  const id=createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)"+
    " VALUES(?,?,'active',?,?)").bind(id,staffMemberId,now,now).run();
  const access=new AccessService(db),ctx=createRequestContext("development");
  const role=await access.createRole(ctx,founder,{
    roleKey:"payroll807-"+id.slice(-8),displayName:"Payroll 807 scoped",
    permissionKeys:permissions
  });
  await access.assignRole(ctx,founder,{userId:id,roleId:parseCanonicalId<"access_role">(role),scopeType:"CENTER",scopeId:centerId as CanonicalId<"center">});
  return {userId:id,staffMemberId,externalProvider:"local_password",
    externalSubject:"local-password:"+id,email:"pay807-"+id.slice(-8)+"@pino.invalid"};
}

describe("PAP-807 BO private per-staff payroll settlement and Paid receipt",()=>{
  beforeAll(async()=>{
    const boot=await ensureFounderBootstrap(db,createRequestContext("development"),"pay807-founder@pino.invalid");
    founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",
      externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
    await ensurePermissionRegistry(db,createRequestContext("development"));
    centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    reader=await scopedUser(["team.bo.access","payroll.period.view","payroll.daily.view",
      "payroll.settlement.view"]);
    outsider=await scopedUser(["team.bo.access"]);
    staffA=await createStaff("Payroll settlement A");
    staffB=await createStaff("Payroll settlement B");
    staffC=await createStaff("Payroll settlement pending");
    await recordWork(staffA,true);await recordWork(staffB,true,true);await recordWork(staffC,false);
    const p=await call(founder,"POST","workforce/payroll/periods",
      {centerId,name:"Kỳ ngày 20",startDate:day,endDate:day},"period-807-create");
    expect(p.status).toBe(201);
    periodId=data<{id:string}>(p).id;
  });

  it("PAP-1956 observed preview matches canonical output and detects changed source without a command",async()=>{
    const worker=await createStaff("Observed preview fixture");
    await recordWork(worker,true);
    const service=new PayrollSettlementService(db,new AccessService(db));
    const context=createRequestContext("development");
    const center=parseCanonicalId<"center">(centerId);
    const period=parseCanonicalId<"payroll_period">(periodId);
    const readSet=new PayrollSourceReadSet();
    const observed=await service.preview(context,founder,center,period,worker,readSet);
    const plain=await service.preview(context,founder,center,period,worker);
    expect(observed).toEqual(plain);
    expect(observed.amountMinor).toBe(75_000);
    const assertions=readSet.assertions(db);
    expect(assertions.length).toBeGreaterThanOrEqual(15);
    for(const result of await db.batch(assertions))expect(result.results).toEqual([{guard_ok:1}]);
    await db.prepare("INSERT INTO workforce_staff_compensation_history("+
      "id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,"+
      "created_by_user_id,created_at,updated_by_user_id,updated_at)"+
      " VALUES(?,?,?,30000,'VND',NULL,1,?,?,?,?,?)")
      .bind(createCanonicalId<"staff_compensation">(),worker,day,
      createCanonicalId<"payroll_test_mutation">(),founder.userId,now,founder.userId,now).run();
    await expect(db.batch(readSet.assertions(db))).rejects.toThrow(/malformed JSON/i);
    const fresh=await service.preview(context,founder,center,period,worker);
    expect(fresh.amountMinor).toBe(90_000);
    expect(fresh.sourceFingerprint).not.toBe(observed.sourceFingerprint);
  });

  it("blocks unauthorized preview/finalize and permits read-only scoped preview",async()=>{
    expect((await call(outsider,"GET",previewPath(staffA))).status).toBe(403);
    const r=await call(reader,"GET",previewPath(staffA));
    expect(r.status).toBe(200);
    const preview=data<SettlementPreview>(r);
    expect(preview.staffMemberId).toBe(staffA);
    expect(preview.days).toHaveLength(1);
    expect(preview.amountMinor).toBe(75_000);
    expect(preview.warnings).toEqual([]);
    expect(preview.sourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
    const nonFounder=await scopedUser(["team.bo.access","payroll.period.view","payroll.daily.view","payroll.settlement.view","payroll.settlement.manage"]);
    expect((await call(nonFounder,"POST",finalizePath(staffA),{centerId,expectedFingerprint:preview.sourceFingerprint,acknowledgedWarnings:[]},"nonfounder-finalize-807")).status).toBe(403);
    expect((await call(reader,"POST",finalizePath(staffA),
      {centerId,expectedFingerprint:preview.sourceFingerprint,acknowledgedWarnings:[]},
      "reader-cannot-finalize")).status).toBe(403);
  });

  it("finalizes only Staff A with atomic period/day locks; replays idempotently",async()=>{
    const preview=data<SettlementPreview>(await call(founder,"GET",previewPath(staffA)));
    const body={centerId,expectedFingerprint:preview.sourceFingerprint,acknowledgedWarnings:[]};
    const concurrent=await Promise.all([
      call(founder,"POST",finalizePath(staffA),body,"finalize-staff-a-807"),
      call(founder,"POST",finalizePath(staffA),body,"race-different-key-staff-a"),
    ]);
    expect(concurrent.map(x=>x.status).sort()).toEqual([201,409]);
    const first=concurrent.find(x=>x.status===201)!;
    const row=data<Settlement>(first);
    expect(row.status).toBe("FINALIZED");
    expect(row.amountMinor).toBe(75_000);
    expect((await call(founder,"POST",finalizePath(staffA),body,"finalize-staff-a-807")).status).toBe(201);
    expect((await call(founder,"POST",finalizePath(staffA),body,"different-key-staff-a")).status).toBe(409);
    expect((await db.prepare("SELECT count(*) n FROM payroll_period_date_locks WHERE period_id=?")
      .bind(periodId).first<{n:number}>())?.n).toBe(1);
    expect((await db.prepare("SELECT count(*) n FROM payroll_daily_edit_locks WHERE staff_member_id=?")
      .bind(staffA).first<{n:number}>())?.n).toBe(1);
    expect((await db.prepare("SELECT count(*) n FROM payroll_daily_edit_locks WHERE staff_member_id=?")
      .bind(staffB).first<{n:number}>())?.n).toBe(0);
    const aggregate=await call(founder,"GET",base()+"/settlements?centerId="+centerId);
    expect(aggregate.status).toBe(200);
    expect(data<{stage:string}>(aggregate).stage).toBe("SOME_FINALIZED");
    await expect(db.prepare("UPDATE payroll_periods SET end_date='2026-10-21' WHERE id=?")
      .bind(periodId).run()).rejects.toThrow(/PAYROLL_PERIOD_DATES_LOCKED/);
  });

  it("requires explicit acknowledgement for pending timekeeping, leaving Paid separate",async()=>{
    const p=data<SettlementPreview>(await call(founder,"GET",previewPath(staffC)));
    expect(p.warnings.some(x=>x.includes("DAY_UNRESOLVED"))).toBe(true);
    const request={centerId,expectedFingerprint:p.sourceFingerprint,acknowledgedWarnings:[]};
    expect((await call(founder,"POST",finalizePath(staffC),request,"pending-no-ack-807")).status).toBe(409);
    const ack=await call(founder,"POST",finalizePath(staffC),
      {...request,acknowledgedWarnings:p.warnings},"pending-ack-807");
    expect(ack.status).toBe(201);
    expect(data<Settlement>(ack).status).toBe("FINALIZED");
    const audit=await db.prepare("SELECT count(*) n FROM audit_events WHERE action='PAYROLL_STAFF_FINALIZED'")
      .first<{n:number}>();
    expect(audit?.n).toBe(2);
  });

  it("PAP-1956 blocks pending extra-time even with acknowledgement and guards both serialization orders",async()=>{
    const before=data<SettlementPreview>(await call(founder,"GET",previewPath(staffB)));
    const shift=await db.prepare("SELECT id FROM workforce_shift_assignments WHERE staff_member_id=? AND work_date=?")
      .bind(staffB,day).first<{id:string}>();
    expect(shift?.id).toBeTruthy();
    const staff=await scopedUser(["payroll.extra_time.view_own","payroll.extra_time.request"],staffB as CanonicalId<"staff_member">);
    const service=new StaffExtraTimeRequestService(db,new AccessService(db));
    const ctx=createRequestContext("development");
    const input={centerId:centerId as CanonicalId<"center">,assignmentId:shift!.id as CanonicalId<"shift_assignment">,
      workDate:day,startAt:"2026-10-20T10:45:00.000Z",endAt:"2026-10-20T10:55:00.000Z",
      reason:"Requested extra setup before scheduled shift"};
    const request=await service.create(ctx,staff,input,"pending-staff-b-807");
    const pending=data<SettlementPreview>(await call(founder,"GET",previewPath(staffB)));
    expect(pending.warnings).toContain("EXTRA_TIME_PENDING:"+day+":1");
    expect(pending.sourceFingerprint).not.toBe(before.sourceFingerprint);
    expect(pending.amountMinor).toBe(before.amountMinor);
    const count=async(table:string,where:string,key:string)=>(await db.prepare("SELECT count(*) n FROM "+table+" WHERE "+where+"=?").bind(key).first<{n:number}>())?.n;
    const auditBefore=await count("audit_events","action","PAYROLL_STAFF_FINALIZED");
    for(const [fingerprint,warnings,key] of [[before.sourceFingerprint,[],"stale-preview-807"],[pending.sourceFingerprint,[],"unack-pending-807"],[pending.sourceFingerprint,pending.warnings,"ack-pending-807"]] as const){
      const denied=await call(founder,"POST",finalizePath(staffB),
        {centerId,expectedFingerprint:fingerprint,acknowledgedWarnings:warnings},key);
      expect(denied.status).toBe(409);
      expect(JSON.stringify(denied.body)).toContain("PAYROLL_SETTLEMENT_EXTRA_TIME_PENDING");
    }
    // Simulate a stale service precheck racing a committed request: DB itself rejects.
    await expect(db.prepare("INSERT INTO payroll_staff_settlements(id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(createCanonicalId<"payroll_staff_settlement">(),periodId,centerId,staffB,before.periodVersion,before.periodStartDate,before.periodEndDate,JSON.stringify(before),before.amountMinor,before.sourceFingerprint,"[]","direct-race-807",founder.userId,now).run()).rejects.toThrow(/PAYROLL_SETTLEMENT_EXTRA_TIME_PENDING/);
    expect(await count("payroll_staff_settlements","staff_member_id",staffB)).toBe(0);
    expect(await count("payroll_daily_edit_locks","staff_member_id",staffB)).toBe(0);
    expect(await count("audit_events","action","PAYROLL_STAFF_FINALIZED")).toBe(auditBefore);
    const decision=await call(founder,"POST","workforce/payroll/extra-time/reviews/"+request.id+"/decision",
      {centerId,decision:"REJECTED",reason:"Reviewed and rejected extra time"},"review-staff-b-807");
    expect(decision.status).toBe(201);
    const resolved=data<SettlementPreview>(await call(founder,"GET",previewPath(staffB)));
    expect(resolved.warnings.some(w=>w.startsWith("EXTRA_TIME_PENDING:"))).toBe(false);
    const finalized=await call(founder,"POST",finalizePath(staffB),
      {centerId,expectedFingerprint:resolved.sourceFingerprint,acknowledgedWarnings:resolved.warnings},
      "finalize-staff-b-807");
    expect(finalized.status).toBe(201);
    const row=data<Settlement>(finalized);
    expect(row.snapshot.extraTimeDecisions).toHaveLength(1);
    expect((await service.create(ctx,staff,input,"pending-staff-b-807")).id).toBe(request.id);
    const late={...input,startAt:"2026-10-20T10:55:00.000Z",endAt:"2026-10-20T11:00:00.000Z"};
    const requestAuditBefore=await count("audit_events","action","PAYROLL_EXTRA_TIME_REQUESTED");
    await expect(service.create(ctx,staff,late,"late-staff-b-807")).rejects.toThrow(/PAYROLL_EXTRA_REQUEST_FINALIZED_LOCK/);
    // Reverse serialization order: finalized settlement already committed before request insert.
    await expect(db.prepare("INSERT INTO payroll_extra_time_requests(id,center_id,staff_member_id,assignment_id,work_date,requested_start_at,requested_end_at,reason,created_by_user_id,created_at,idempotency_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .bind(createCanonicalId<"payroll_extra_time_request">(),centerId,staffB,shift!.id,day,late.startAt,late.endAt,late.reason,staff.userId,now,"direct-late-807").run()).rejects.toThrow(/PAYROLL_EXTRA_REQUEST_FINALIZED_LOCK/);
    expect(await count("payroll_extra_time_requests","staff_member_id",staffB)).toBe(1);
    expect(await count("audit_events","action","PAYROLL_EXTRA_TIME_REQUESTED")).toBe(requestAuditBefore);
    await expect(db.prepare("UPDATE payroll_staff_settlements SET amount_minor=1 WHERE id=?")
      .bind(row.id).run()).rejects.toThrow(/PAYROLL_SETTLEMENT_IMMUTABLE/);
  });

  it("Paid is append-only and retry-safe; cannot pay twice or without permission",async()=>{
    const aggregate=data<{settlements:Settlement[]}>(await call(founder,"GET",base()+"/settlements?centerId="+centerId));
    const row=aggregate.settlements.find(s=>s.staffMemberId===staffA)!;
    const path="workforce/payroll/settlements/"+row.id+"/paid";
    const request={centerId,paymentDate:day,paymentReference:"confirmation-807"};
    expect((await call(reader,"POST",path,request,"reader-cannot-pay-807")).status).toBe(403);
    const first=await call(founder,"POST",path,request,"paid-staff-a-807");
    expect(first.status).toBe(201);
    expect(data<Settlement>(first).status).toBe("PAID");
    expect((await call(founder,"POST",path,request,"paid-staff-a-807")).status).toBe(201);
    expect((await call(founder,"POST",path,request,"paid-duplicate-807")).status).toBe(409);
    expect((await call(founder,"POST",path,{...request,paymentReference:"changed"},
      "paid-staff-a-807")).status).toBe(409);
    const event=await db.prepare("SELECT id FROM payroll_staff_payment_events WHERE settlement_id=?")
      .bind(row.id).first<{id:string}>();
    expect(event?.id).toBeTruthy();
    await expect(db.prepare("DELETE FROM payroll_staff_payment_events WHERE id=?")
      .bind(event!.id).run()).rejects.toThrow(/PAYROLL_PAYMENT_IMMUTABLE/);
  });

  it("PAP-1956 observed 31-day preview stays within candidate statement budget",async()=>{
    const worker=await createStaff("Observed monthly fixture");
    const periodResponse=await call(founder,"POST","workforce/payroll/periods",
      {centerId,name:"QA monthly read set",startDate:"2026-11-01",endDate:"2026-12-01"},"period-1956-monthly-source");
    expect(periodResponse.status,JSON.stringify(periodResponse.body)).toBe(201);
    const period=parseCanonicalId<"payroll_period">(data<{id:string}>(periodResponse).id);
    const center=parseCanonicalId<"center">(centerId);
    for(let i=1;i<=31;i++){
      const date=new Date(Date.UTC(2026,10,i)).toISOString().slice(0,10);
      await recordWork(worker,true,false,date,i===1);
    }
    const service=new PayrollSettlementService(db,new AccessService(db));
    const context=createRequestContext("development");
    const readSet=new PayrollSourceReadSet();
    const started=Date.now();
    const observed=await service.preview(context,founder,center,period,worker,readSet);
    expect(observed.days).toHaveLength(31);
    expect(observed.amountMinor).toBe(31*75_000);
    expect(observed.warnings).toEqual([]);
    const assertions=readSet.assertions(db);
    expect(assertions.length).toBeLessThanOrEqual(400);
    expect(assertions.length).toBeLessThanOrEqual(20);
    expect(observed).toEqual(await service.preview(context,founder,center,period,worker));
    for(const result of await db.batch(assertions))expect(result.results).toEqual([{guard_ok:1}]);
    console.info("PAP1956_MONTHLY_LOCAL_OBSERVATIONS",assertions.length,"elapsed_ms",Date.now()-started);
  },30_000);

});
