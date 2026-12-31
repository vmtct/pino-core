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
import type { ExtraTimeReviewRow,ExtraTimeReviewPage } from "../src/modules/workforce/application/bo-extra-time-review-service";
import { StaffExtraTimeRequestService } from "../src/modules/workforce/application/staff-extra-time-service";
import { PayrollSettlementService } from "../src/modules/workforce/application/payroll-settlement-service";
const db=env.DB,day="2026-10-20",now="2026-10-20T00:00:00.000Z";
const local=(time:string)=>day+"T"+time+":00+07:00";
const iso=(time:string)=>new Date(local(time)).toISOString();
const path="workforce/payroll/extra-time/reviews";
let centerId:CanonicalId<"center">,otherCenter:CanonicalId<"center">;
let founder:AccessPrincipal,reader:AccessPrincipal,managerOnly:AccessPrincipal,manager:AccessPrincipal;
const call=(who:AccessPrincipal,method:string,route:string,body?:unknown,key?:string)=>
  executeBoAccessAsPrincipal(env,{method,path:route,body,...(key?{idempotencyKey:key}:{})},who);
const data=<T>(r:{body:unknown}):T=>(r.body as {data:T}).data;
let seq=0;
async function user(permissions:string[]):Promise<AccessPrincipal>{
  const id=createCanonicalId<"access_user">();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)"+
    " VALUES(?,NULL,'active',?,?)").bind(id,now,now).run();
  const access=new AccessService(db);
  const role=await access.createRole(createRequestContext("development"),founder,{
    roleKey:"pay803-"+id.slice(-8),displayName:"Review fixtures",permissionKeys:permissions,
  });
  await access.assignRole(createRequestContext("development"),founder,{
    userId:id,roleId:role,scopeType:"CENTER",scopeId:centerId,
  });
  return {userId:id,staffMemberId:null,externalProvider:"local_password",
    externalSubject:"local-password:"+id,email:"pap803-"+id+"@pino.invalid"};
}
async function fixture(options?:{lock?:boolean;from?:string;to?:string;staffId?:CanonicalId<"staff_member">}):Promise<{
  staff:string;request:string;assignment:string;session:string;
}>{
  const index=++seq;
  const staff=options?.staffId??createCanonicalId<"staff_member">();
  await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at)"+
    " VALUES(?,?,'active',?,?)").bind(staff,"PAP803 staff "+index,now,now).run();
  const template=createCanonicalId<"shift_template">(),assignment=createCanonicalId<"shift_assignment">();
  await db.prepare("INSERT INTO workforce_shift_templates"+
    "(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at)"+
    " VALUES(?,?,?,'PAP803 Shift','18:00','21:00','ACTIVE',?,?)")
    .bind(template,centerId,"pap803-"+template.slice(-8),now,now).run();
  await db.prepare("INSERT INTO workforce_shift_assignments"+
    "(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,"+
    "effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,"+
    "coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,"+
    "cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)"+
    " VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
    .bind(assignment,staff,centerId,day,template,day+"T18:00",day+"T21:00",
      JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:template}),
      founder.userId,now,founder.userId,now,now,now).run();
  const session=createCanonicalId<"timekeeping_session">();
  await db.prepare("INSERT INTO workforce_timekeeping_sessions"+
    "(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,"+
    "close_mutation_id,created_at,updated_at)"+
    " VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)")
    .bind(session,staff,centerId,assignment,day,local("17:30"),now,now).run();
  await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,"+
    "close_mutation_id=?,updated_at=? WHERE id=?")
    .bind(local("21:30"),createCanonicalId<"workforce_mutation">(),now,session).run();
  const rate=createCanonicalId<"staff_compensation">();
  await db.prepare("INSERT INTO workforce_staff_compensation_history"+
    "(id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,"+
    "created_by_user_id,created_at,updated_by_user_id,updated_at)"+
    " VALUES(?,?,?,?,'VND',NULL,1,?,?,?,?,?)")
    .bind(rate,staff,"2026-10-01",25000,rate,founder.userId,now,founder.userId,now).run();
  const request=createCanonicalId<"payroll_extra_time_request">();
  await db.prepare("INSERT INTO payroll_extra_time_requests"+
    "(id,center_id,staff_member_id,assignment_id,work_date,requested_start_at,requested_end_at,"+
    "reason,status,created_by_user_id,created_at,idempotency_key)"+
    " VALUES(?,?,?,?,?,?,?,?, 'PENDING',?,?,?)")
    .bind(request,centerId,staff,assignment,day,iso(options?.from??"17:35"),iso(options?.to??"17:45"),
      "Room setup took extra time",founder.userId,now,"pay803-req-"+index).run();
  if(options?.lock){
    // A withdrawn request permits settlement; pending requests cannot be finalized.
    await db.prepare("UPDATE payroll_extra_time_requests SET status='WITHDRAWN' WHERE id=?").bind(request).run();
    // PAP-807 requires an actual immutable settlement before a Staff×day lock.
    // Seed all three records as one transaction; never bypass the orphan-lock guard.
    const periodId=createCanonicalId<"payroll_period">();
    const settlementId=createCanonicalId<"payroll_staff_settlement">();
    await db.batch([
      db.prepare("INSERT INTO payroll_periods(id,center_id,name,start_date,end_date,"+
        "created_idempotency_key,created_input_json,created_by_user_id,created_at)"+
        " VALUES(?,?,?,?,?,?,?,?,?)")
        .bind(periodId,centerId,"PAP803 lock fixture",day,day,"pay803-lock-period-"+index,
          JSON.stringify({name:"PAP803 lock fixture",startDate:day,endDate:day}),founder.userId,now),
      db.prepare("INSERT INTO payroll_staff_settlements("+
        "id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,"+
        "snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,"+
        "finalize_idempotency_key,finalized_by_user_id,finalized_at)"+
        " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(settlementId,periodId,centerId,staff,1,day,day,
          JSON.stringify({source:"PAP-803 fixture",days:[{workDate:day,status:"READY",amountMinor:62_500}],
            adjustments:[],adjustmentsMinor:0,amountMinor:62_500}),
          62_500,"b".repeat(64),"[]",
          "pay803-lock-finalize-"+index,founder.userId,now),
      db.prepare("INSERT INTO payroll_period_date_locks("+
        "period_id,first_settlement_id,locked_by_user_id,locked_at) VALUES(?,?,?,?)")
        .bind(periodId,settlementId,founder.userId,now),
      db.prepare("INSERT INTO payroll_daily_edit_locks(center_id,staff_member_id,"+
        "work_date,settlement_id,locked_at) VALUES(?,?,?,?,?)")
        .bind(centerId,staff,day,settlementId,now),
    ]);
  }
  return {staff,request,assignment,session};
}
const action=(f:{request:string},type:"APPROVED"|"REJECTED"="APPROVED",from="17:36",to="17:42")=>({
  centerId,decision:type,reason:"Manager verified actual setup and work",
  ...(type==="APPROVED"?{approvedStartAt:local(from),approvedEndAt:local(to)}:{}),
});
const review=(who:AccessPrincipal,f:{request:string},body:Record<string,unknown>,key:string)=>
  call(who,"POST",path+"/"+f.request+"/decision",body,key);
describe("PAP-803 BO extra-time review, immutable D1 decisions",()=>{
  beforeAll(async()=>{
    const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"pay803-founder@pino.invalid");
    founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",
      externalSubject:"local-password:"+bootstrap.founderUserId,email:bootstrap.normalizedEmail};
    await ensurePermissionRegistry(db,createRequestContext("development"));
    centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
    otherCenter=createCanonicalId<"center">();
    await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at)"+
      " VALUES(?,'pay803-other','Other','Asia/Ho_Chi_Minh','active',?,?)")
      .bind(otherCenter,now,now).run();
    reader=await user(["team.bo.access","payroll.extra_time.review.view"]);
    managerOnly=await user(["team.bo.access","payroll.extra_time.review.manage"]);
    manager=await user(["team.bo.access","payroll.extra_time.review.view","payroll.extra_time.review.manage"]);
  });
  it("requires Center-scoped read AND manage, no cross-center detail",async()=>{
    const f=await fixture();
    expect((await call(reader,"GET",path+"?centerId="+centerId+"&startDate="+day+"&endDate="+day)).status).toBe(200);
    expect((await review(reader,f,action(f),"test-reader-803")).status).toBe(403);
    expect((await review(managerOnly,f,action(f),"test-manageonly-803")).status).toBe(403);
    expect((await review(manager,f,action(f),"test-nonfounder-803")).status).toBe(403);
    expect((await call(reader,"GET",path+"?centerId="+otherCenter+"&startDate="+day+"&endDate="+day)).status).toBe(403);
    expect((await call(reader,"GET",path+"/"+f.request+"?centerId="+otherCenter)).status).toBe(403);
  });
  it("PAP-1955 exposes scoped advisory review eligibility only for pending unlocked Founder detail",async()=>{
    const f=await fixture();
    const route=path+"/"+f.request+"?centerId="+centerId;
    expect(data(await call(founder,"GET",route))).toMatchObject({reviewEligibility:{centerId,requestId:f.request,canReview:true}});
    for(const actor of [reader,manager])
      expect(data(await call(actor,"GET",route))).toMatchObject({reviewEligibility:{centerId,requestId:f.request,canReview:false}});
    expect((await call(managerOnly,"GET",route)).status).toBe(403);
    expect((await call(reader,"GET",path+"/"+f.request+"?centerId="+otherCenter)).status).toBe(403);
    const done=await review(founder,f,action(f,"REJECTED"),"pap1955-advisory-decision");
    expect(done.status).toBe(201);
    expect(data(done)).not.toHaveProperty("reviewEligibility");
    expect(data(await call(founder,"GET",route))).toMatchObject({reviewEligibility:{centerId,requestId:f.request,canReview:false}});
  });
  it("approves partial interval at historical hourly rate, audits and replays idempotently",async()=>{
    // PAP-2907: reproduce the audit false-positive with a valid UUID ending in the amount text.
    const staffId=(createCanonicalId<"staff_member">().slice(0,-4)+"2500") as CanonicalId<"staff_member">;
    const f=await fixture({staffId});
    const original=await db.prepare("SELECT check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?")
      .bind(f.session).first();
    const created=await review(founder,f,action(f),"pay803-partial-001");
    expect(created.status).toBe(201);
    const row=data<ExtraTimeReviewRow>(created);
    expect(row).not.toHaveProperty("staffLegalFullName");
    const readback=await call(reader,"GET",path+"/"+f.request+"?centerId="+centerId);
    expect(readback.status).toBe(200);
    expect(data<ExtraTimeReviewRow>(readback)).toMatchObject({
      staffLegalFullName:null,createdAt:now,createdBy:null,submittedBy:null,updatedAt:null,updatedBy:null,
      decision:{reviewerLegalFullName:null,amountMinor:2500,minutes:6},
    });
    expect(row).toMatchObject({id:f.request,status:"APPROVED",decision:{
      type:"APPROVED",minutes:6,amountMinor:2500,hourlyRateMinor:25000,reviewerId:founder.userId,
    }});
    expect(row.decision?.rateEntryId).toBeTypeOf("string");
    expect(row.decision?.sourceFingerprint).toMatch(/^[a-f0-9]{64}$/);
    const own=await new StaffExtraTimeRequestService(db,{authorize:async()=>{}}).list(
      {...founder,staffMemberId:f.staff as NonNullable<AccessPrincipal["staffMemberId"]>},centerId,day);
    expect(own.data.find(x=>x.id===f.request)).toMatchObject({status:"APPROVED",
      review:{type:"APPROVED",reason:"Manager verified actual setup and work",
      approvedStartAt:iso("17:36"),approvedEndAt:iso("17:42")}});
    const replay=await review(founder,f,action(f),"pay803-partial-001");
    expect(replay.status).toBe(201);
    expect(data<ExtraTimeReviewRow>(replay).decision?.id).toBe(row.decision?.id);
    expect((await review(founder,f,{...action(f),reason:"Different audit reason"}, "pay803-partial-001")).status).toBe(409);
    expect(await db.prepare("SELECT check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?")
      .bind(f.session).first()).toEqual(original);
    const audit=await db.prepare("SELECT payload_json FROM audit_events WHERE action='PAYROLL_EXTRA_TIME_REVIEWED'"+
      " AND subject_id=?").bind(row.decision!.id).first<{payload_json:string}>();
    expect(audit).not.toBeNull();
    const payload:unknown=JSON.parse(audit!.payload_json);
    // The UUID may contain the amount text; only the exact approved audit fields are allowed.
    expect(f.staff.endsWith("2500")).toBe(true);
    expect(payload).toStrictEqual({
      centerId,requestId:f.request,staffMemberId:f.staff,workDate:day,decision:"APPROVED",
      actorSubject:founder.externalSubject,actorEmail:founder.email,
    });
    await expect(db.prepare("UPDATE payroll_extra_time_decisions SET amount_minor=1 WHERE id=?")
      .bind(row.decision!.id).run()).rejects.toThrow();
    await expect(db.prepare("DELETE FROM payroll_extra_time_decisions WHERE id=?")
      .bind(row.decision!.id).run()).rejects.toThrow();
  });
  it("rejects with reason without rate, duration or amount; pending and rejected have no cash",async()=>{
    const f=await fixture();
    const resp=await review(founder,f,action(f,"REJECTED"),"pay803-reject-001");
    expect(resp.status).toBe(201);
    expect(data<ExtraTimeReviewRow>(resp)).toMatchObject({
      status:"REJECTED",decision:{type:"REJECTED",minutes:null,amountMinor:null,rateEntryId:null},
    });
    const page=await call(reader,"GET",path+"?centerId="+centerId+"&startDate="+day+
      "&endDate="+day+"&status=REJECTED");
    expect(page.status).toBe(200);
    const rows=data<ExtraTimeReviewPage>(page);
    expect(rows.data.find(x=>x.id===f.request)).toMatchObject({createdAt:now,createdBy:null,submittedBy:null,staffLegalFullName:null,updatedAt:null,updatedBy:null});
  });
  it("fails closed on standard paid time, outside request, withdrawn and finalized staff day",async()=>{
    const paid=await fixture({from:"18:05",to:"18:30"});
    expect((await review(founder,paid,action(paid,"APPROVED","18:15","18:25"),
      "pay803-already-paid")).status).toBe(409);
    expect((await review(founder,paid,action(paid,"APPROVED","18:01","18:06"),
      "pay803-outside")).status).toBe(409);
    const withdraw=await fixture();
    await db.prepare("UPDATE payroll_extra_time_requests SET status='WITHDRAWN' WHERE id=?")
      .bind(withdraw.request).run();
    expect((await review(founder,withdraw,action(withdraw),"pay803-withdraw")).status).toBe(409);
    const locked=await fixture({lock:true});
    expect(data(await call(founder,"GET",path+"/"+locked.request+"?centerId="+centerId))).toMatchObject({reviewEligibility:{centerId,requestId:locked.request,canReview:false}});
    expect((await review(founder,locked,action(locked),"pay803-finalized")).status).toBe(409);
    const separate=await fixture();
    expect((await review(founder,separate,action(separate),"pay803-draft-other")).status).toBe(201);
  });
  it("PAP-3182 revalidates corrected actual presence before approving; stale requests can still be rejected",async()=>{
    const f=await fixture();
    const before=await db.prepare("SELECT check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?")
      .bind(f.session).first<{check_in_at:string;check_out_at:string}>();
    await db.prepare("INSERT INTO workforce_timekeeping_corrections"+
      "(id,timekeeping_session_id,correction_type,reason,original_facts_json,corrected_check_in_at,"+
      "corrected_check_out_at,created_by_user_id,supersedes_correction_id,created_at)"+
      " VALUES(?,?,'CHECK_IN_AT',?,?,?,?,?,NULL,?)")
      .bind(createCanonicalId<"timekeeping_correction">(),f.session,"Corrected arrival after review of evidence",
        JSON.stringify({checkInAt:before!.check_in_at,checkOutAt:before!.check_out_at,
          assignmentId:f.assignment,workDate:day}),
        local("17:43"),before!.check_out_at,founder.userId,now).run();
    expect((await review(founder,f,action(f),"pap3182-corrected")).status).toBe(409);
    expect((await review(founder,f,action(f,"REJECTED"),"pap3182-reject-stale")).status).toBe(201);
  });
  it("concurrent attempts to review same request can only produce one decision",async()=>{
    const f=await fixture();
    const first=review(founder,f,action(f),"pay803-race-001");
    const second=review(founder,f,action(f,"REJECTED"),"pay803-race-002");
    const out=await Promise.all([first,second]);
    expect(out.filter(r=>r.status===201)).toHaveLength(1);
    expect(out.filter(r=>r.status===409)).toHaveLength(1);
    const count=await db.prepare("SELECT count(*) total FROM payroll_extra_time_decisions WHERE request_id=?")
      .bind(f.request).first<{total:number}>();
    expect(count!.total).toBe(1);
  });
  it("PAP-805 includes approved minutes once, clears decided pending, and rejects stale finalization",async()=>{
    const f=await fixture();
    const approved=await review(founder,f,action(f),"pay805-approved-extra-ledger");
    expect(approved.status).toBe(201);
    const amount=data<ExtraTimeReviewRow>(approved).decision!.amountMinor;
    expect(amount).toBe(2500);
    // Reuse the existing same-center period seeded by the finalized-lock fixture:
    // overlapping payroll periods are deliberately prohibited by the DB.
    const periodRow=await db.prepare("SELECT id FROM payroll_periods WHERE center_id=?"+
      " AND start_date=? AND end_date=? ORDER BY created_at,id LIMIT 1")
      .bind(centerId,day,day).first<{id:string}>();
    expect(periodRow?.id).toBeTruthy();
    const periodId=periodRow!.id as CanonicalId<"payroll_period">;
    const service=new PayrollSettlementService(db,new AccessService(db));
    const preview=await service.preview(createRequestContext("development"),founder,centerId,periodId,
      f.staff as CanonicalId<"staff_member">);
    expect(preview.extraTimeMinor).toBe(2500);
    expect(preview.extraTimeDecisions).toMatchObject([{
      requestId:f.request,decision:"APPROVED",amountMinor:2500,approvedMinutes:6,
    }]);
    expect(preview.warnings.some(w=>w.startsWith("EXTRA_TIME_PENDING:"))).toBe(false);
    const dailyMinor=preview.days.filter(d=>d.status==="READY")
      .reduce((sum,d)=>sum+(d.amountMinor??0),0);
    expect(preview.amountMinor).toBe(dailyMinor+2500);
    const stale={...preview,extraTimeDecisions:[],extraTimeMinor:0};
    await expect(db.prepare("INSERT INTO payroll_staff_settlements("+
      "id,period_id,center_id,staff_member_id,period_version,period_start_date,period_end_date,"+
      "snapshot_json,amount_minor,source_fingerprint,acknowledged_warnings_json,"+
      "finalize_idempotency_key,finalized_by_user_id,finalized_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(createCanonicalId<"payroll_staff_settlement">(),periodId,centerId,f.staff,preview.periodVersion,
        day,day,JSON.stringify(stale),preview.amountMinor,preview.sourceFingerprint,"[]",
        "pap805-stale-ledger",founder.userId,now).run())
      .rejects.toThrow(/PAYROLL_EXTRA_DECISION_STALE_AT_FINALIZE/);
    const saved=await service.finalize(createRequestContext("development"),founder,centerId,periodId,
      f.staff as CanonicalId<"staff_member">,preview.sourceFingerprint,preview.warnings,
      "pap805-finalize-extra-ledger");
    expect(saved.amountMinor).toBe(preview.amountMinor);
    expect(saved.snapshot.extraTimeDecisions).toHaveLength(1);
  });
});
