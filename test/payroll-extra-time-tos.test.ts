import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {ensureInitialCenter} from "../src/modules/center/application/bootstrap";
import {D1CenterRepository} from "../src/modules/center/infrastructure/d1/center-repository";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeTosLearningAsPrincipal} from "../src/transport/tos/tos-transport";
import type {ExtraTimeRequest} from "../src/modules/workforce/application/staff-extra-time-service";

type Reply={status:number;body:unknown};
const db=env.DB,day="2026-10-20",now="2026-10-20T00:00:00.000Z",ctx=()=>createRequestContext("development");
let founder:AccessPrincipal,access:AccessService;
let centerId:CanonicalId<"center">,otherCenter:CanonicalId<"center">;
let staffId:CanonicalId<"staff_member">,otherStaffId:CanonicalId<"staff_member">;
let staffUser:AccessPrincipal,limited:AccessPrincipal,otherUser:AccessPrincipal;
let assignmentId:CanonicalId<"shift_assignment">;
const endpoint="workforce/payroll/extra-time";
const at=(clock:string)=>day+"T"+clock+":00+07:00";
async function staff(prefix:string,perms:string[]){
 const staffId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">();
 const email=prefix+"-"+userId.slice(-8)+"@pino.invalid";
 await db.batch([
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,email,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)")
    .bind(staffId,prefix,email,now,now),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
    .bind(userId,staffId,now,now),
 ]);
 const roleId=await access.createRole(ctx(),founder,{roleKey:prefix+"-"+userId.slice(-8),displayName:prefix,permissionKeys:perms});
 await access.assignRole(ctx(),founder,{userId,roleId,scopeType:"CENTER",scopeId:centerId});
 return {staffId,principal:{userId,staffMemberId:staffId,externalProvider:"local_password",
   externalSubject:"local-password:"+userId,email} satisfies AccessPrincipal};
}
async function shift(staff:string,targetCenter=centerId){
 const template=createCanonicalId<"shift_template">(),assignment=createCanonicalId<"shift_assignment">();
 await db.prepare("INSERT INTO workforce_shift_templates"+
  "(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at)"+
  " VALUES(?,?,?,'Extra time shift','18:00','21:00','ACTIVE',?,?)")
  .bind(template,targetCenter,"PAP802-"+template.slice(-8),now,now).run();
 await db.prepare("INSERT INTO workforce_shift_assignments"+
  "(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,"+
  "effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,"+
  "assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,"+
  "replaces_assignment_id,created_at,updated_at)"+
  " VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
  .bind(assignment,staff,targetCenter,day,template,day+"T18:00",day+"T21:00",
   JSON.stringify({sourceType:"SHIFT_TEMPLATE",shiftTemplateId:template}),
   founder.userId,now,founder.userId,now,now,now).run();
 const session=createCanonicalId<"timekeeping_session">();
 await db.prepare("INSERT INTO workforce_timekeeping_sessions"+
  "(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,"+
  "close_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)")
  .bind(session,staff,targetCenter,assignment,day,at("17:30"),now,now).run();
 await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,"+
  "close_mutation_id=?,updated_at=? WHERE id=?")
  .bind(at("21:30"),createCanonicalId<"workforce_mutation">(),now,session).run();
 return assignment;
}
async function call(who:AccessPrincipal,method:string,body:Record<string,unknown>,key?:string):Promise<Reply>{
 return executeTosLearningAsPrincipal(env,{
  method,path:endpoint,body,...(key?{idempotencyKey:key}:{}),
 },who);
}
const payload=(startAt=at("17:35"),endAt=at("17:45"))=>({
 centerId,assignmentId,workDate:day,startAt,endAt,reason:"Arrived early to prepare the space",
});
const data=<T>(response:Reply):T=>(response.body as {data:T}).data;
describe("PAP-802 own-shift TOS extra-time requests",()=>{
 beforeAll(async()=>{
  const boot=await ensureFounderBootstrap(db,ctx(),"pap802-founder@pino.invalid");
  founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",
   externalSubject:"local-password:"+boot.founderUserId,email:boot.normalizedEmail};
  await ensurePermissionRegistry(db,ctx());access=new AccessService(db);
  centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  otherCenter=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at)"+
   " VALUES(?,'payroll802-other','Other','Asia/Ho_Chi_Minh','active',?,?)")
   .bind(otherCenter,now,now).run();
  const a=await staff("pap802-staff",["payroll.extra_time.view_own","payroll.extra_time.request"]);
  staffId=a.staffId;staffUser=a.principal;
  const b=await staff("pap802-limited",["payroll.extra_time.view_own"]);
  limited=b.principal;
  const c=await staff("pap802-other",["payroll.extra_time.view_own","payroll.extra_time.request"]);
  otherStaffId=c.staffId;otherUser=c.principal;
  assignmentId=await shift(staffId);
  const rateId=createCanonicalId<"staff_compensation">();
  await db.prepare("INSERT INTO workforce_staff_compensation_history"+
   "(id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,"+
   "created_by_user_id,created_at,updated_by_user_id,updated_at)"+
   " VALUES(?,?,?,?,'VND',NULL,1,?,?,?,?,?)")
   .bind(rateId,staffId,"2026-10-01",25_000,rateId,founder.userId,now,founder.userId,now).run();
  await shift(otherStaffId);
 });
 it("staff history starts empty and read-only staff cannot author requests",async()=>{
  const empty=await call(staffUser,"GET",{centerId,workDate:day});
  expect(empty.status).toBe(200);
  expect(data<{total:number}>(empty).total).toBe(0);
  const denied=await call(limited,"POST",payload(),"pap802-denied-01");
  expect(denied.status).toBe(403);
  expect((await call(staffUser,"GET",{centerId:otherCenter,workDate:day})).status).toBe(403);
 });
 it("creates own-shift request with no payroll amount and immutable audit",async()=>{
  const result=await call(staffUser,"POST",payload(),"pap802-first-01");
  expect(result.status).toBe(201);
  const row=data<ExtraTimeRequest>(result);
  expect(row).toMatchObject({centerId,staffMemberId:staffId,assignmentId,status:"PENDING",
   reason:"Arrived early to prepare the space"});
  expect(JSON.stringify(row)).not.toContain("amountMinor");
  const audit=await db.prepare("SELECT payload_json FROM audit_events WHERE action='PAYROLL_EXTRA_TIME_REQUESTED'")
   .first<{payload_json:string}>();
  expect(audit?.payload_json).not.toContain("Arrived early");
 });
 it("exact idempotency and no-overlap protects staff from duplicate requests",async()=>{
  const previous=await call(staffUser,"POST",payload(),"pap802-first-01");
  expect(previous.status).toBe(201);
  expect((await call(staffUser,"POST",{...payload(),reason:"Other reason"}, "pap802-first-01")).status).toBe(409);
  expect((await call(staffUser,"POST",payload(at("17:37"),at("17:50")),"pap802-overlap-01")).status).toBe(409);
  const second=await call(staffUser,"POST",payload(at("21:00"),at("21:15")),"pap802-second-01");
  expect(second.status).toBe(201);
  const history=data<{total:number;data:ExtraTimeRequest[]}>(await call(staffUser,"GET",{centerId,workDate:day}));
  expect(history.total).toBe(2);
  expect(history.data.every(x=>x.staffMemberId===staffId)).toBe(true);
  expect((await call(otherUser,"GET",{centerId,workDate:day})).status).toBe(200);
  expect(data<{total:number}>(await call(otherUser,"GET",{centerId,workDate:day})).total).toBe(0);
 });
 it("rejects invalid ranges, foreign shifts, missing assignment/Timekeeping, cross-day and no request key",async()=>{
  expect((await call(staffUser,"POST",payload(at("19:00"),at("18:00")),"pap802-reverse-01")).status).toBe(400);
  expect((await call(staffUser,"POST",payload(at("17:20"),at("17:35")),"pap802-outside-presence-01")).status).toBe(409);
  expect((await call(staffUser,"POST",payload(at("18:30"),at("19:00")),"pap802-already-standard-01")).status).toBe(409);
  expect((await call(staffUser,"POST",payload(at("17:50"),at("18:05")),"pap3182-cross-boundary")).status).toBe(409);
  expect((await call(staffUser,"POST",payload(at("20:50"),at("21:05")),"pap3182-cross-end")).status).toBe(409);
  expect((await call(staffUser,"POST",payload(at("21:20"),at("21:35")),"pap3182-beyond-checkout")).status).toBe(409);
  expect((await call(staffUser,"POST",payload(at("18:00"),"2026-10-21T00:00:00+07:00"),"pap802-day-01")).status).toBe(400);
  expect((await call(staffUser,"POST",{...payload(),assignmentId:createCanonicalId<"shift_assignment">()},"pap802-bad-assignment")).status).toBe(409);
  expect((await call(otherUser,"POST",{...payload(),staffMemberId:staffId},"pap802-other-shift")).status).toBe(409);
  expect((await call(staffUser,"POST",payload())).status).toBe(400);
 });
 it("preserves request ledger and forbids delete or illicit status/content change",async()=>{
  const result=(await db.prepare("SELECT id FROM payroll_extra_time_requests WHERE staff_member_id=? LIMIT 1")
   .bind(staffId).first<{id:string}>())!;
  await expect(db.prepare("DELETE FROM payroll_extra_time_requests WHERE id=?").bind(result.id).run())
   .rejects.toThrow();
  await expect(db.prepare("UPDATE payroll_extra_time_requests SET reason='Changed' WHERE id=?").bind(result.id).run())
   .rejects.toThrow();
  const current=await db.prepare("SELECT count(*) total FROM payroll_extra_time_requests WHERE staff_member_id=?")
   .bind(staffId).first<{total:number}>();
  expect(current?.total).toBe(2);
 });
});
