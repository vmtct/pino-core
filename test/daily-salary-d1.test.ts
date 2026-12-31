import {env} from "cloudflare:test";
import {beforeAll,describe,it,expect} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensureInitialCenter} from "../src/modules/center/application/bootstrap";
import {D1CenterRepository} from "../src/modules/center/infrastructure/d1/center-repository";
import {WorkforceDailySalaryResolver} from "../src/modules/workforce/application/daily-salary-resolver";
import {PayrollSourceReadSet} from "../src/modules/workforce/application/payroll-adjustment-source-read-set";
import {assertExtraTimeSource,assertOutsideAssignmentEnvelope} from "../src/modules/workforce/application/extra-time-source-eligibility";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

const db=env.DB;
const resolver=new WorkforceDailySalaryResolver(db);
const createdAt="2026-10-20T00:00:00.000Z";
const workDate="2026-10-20";
let centerId:CanonicalId<"center">;
let userId:CanonicalId<"access_user">;
let staff:CanonicalId<"staff_member">;
let shiftId:CanonicalId<"shift_assignment">;
let sessionId:CanonicalId<"timekeeping_session">;
const dateTime=(day:string,hour:string)=>day+"T"+hour+":00+07:00";

async function addStaff(label:string) {
 const id=createCanonicalId<"staff_member">();
 await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
  .bind(id,label,createdAt,createdAt).run();
 return id;
}
async function rate(staffId:string,effectiveFrom:string,amount:number) {
 const id=createCanonicalId<"staff_compensation">();
 await db.prepare("INSERT INTO workforce_staff_compensation_history"+
  "(id,staff_member_id,effective_from,amount_minor,currency,note,version,last_mutation_id,created_by_user_id,created_at,updated_by_user_id,updated_at)"+
  " VALUES(?,?,?,?,'VND',NULL,1,?,?,?,?,?)")
  .bind(id,staffId,effectiveFrom,amount,id,userId,createdAt,userId,createdAt).run();
 return id;
}
async function shift(staffId:string,day:string,start:string,end:string,mode:"FULL_SHIFT"|"CUSTOM_RANGE"="FULL_SHIFT") {
 const templateId=createCanonicalId<"shift_template">(),assignmentId=createCanonicalId<"shift_assignment">();
 await db.prepare("INSERT INTO workforce_shift_templates"+
  "(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at)"+
  " VALUES(?,?,?,'PAP800 Shift',?,?,'ACTIVE',?,?)")
  .bind(templateId,centerId,"PAP800-"+templateId.slice(-8),start,end,createdAt,createdAt).run();
 const source=mode==="FULL_SHIFT"
  ? {sourceType:"SHIFT_TEMPLATE",shiftTemplateId:templateId}
  : {sourceType:"MANAGER_CUSTOM",reason:"PAP-800 D1 fixture"};
 await db.prepare("INSERT INTO workforce_shift_assignments"+
  "(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,"+
  "effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,"+
  "coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,"+
  "cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at)"+
  " VALUES(?,?,?,?,?,'SHIFT_TEMPLATE',?,?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)")
  .bind(assignmentId,staffId,centerId,day,templateId,mode,day+"T"+start,day+"T"+end,
    JSON.stringify(source),userId,createdAt,userId,createdAt,createdAt,createdAt).run();
 return assignmentId;
}
async function attendance(staffId:string,assignmentId:string|null,day:string,checkIn:string,checkOut:string|null) {
 const id=createCanonicalId<"timekeeping_session">();
 await db.prepare("INSERT INTO workforce_timekeeping_sessions"+
  "(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,"+
  "close_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)")
  .bind(id,staffId,centerId,assignmentId,day,dateTime(day,checkIn),createdAt,createdAt).run();
 if(checkOut){
  await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=?")
   .bind(dateTime(day,checkOut),createCanonicalId<"workforce_mutation">(),createdAt,id).run();
 }
 return id;
}
describe("PAP-800 D1 daily salary projection from Workforce sources",()=>{
 beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"pap800-founder@pino.invalid");
  userId=bootstrap.founderUserId;
  centerId=(await ensureInitialCenter(new D1CenterRepository(db))).id;
  staff=await addStaff("PAP-800 Staff");
  shiftId=await shift(staff,workDate,"18:00","21:00");
  sessionId=await attendance(staff,shiftId,workDate,"18:01","20:59");
 });
 it("does not pay without hourly rate, and takes latest effective-date history",async()=>{
  const missing=await resolver.resolve(staff,centerId,workDate);
  expect(missing).toMatchObject({status:"RATE_MISSING",amountMinor:null,paidMinutes:null});
  const initial=await rate(staff,"2026-01-01",25_000);
  const first=await resolver.resolve(staff,centerId,workDate);
  expect(first).toMatchObject({
   status:"READY",paidMinutes:150,amountMinor:62_500,rateEntryId:initial,rateVersion:1,
   assignmentIds:[shiftId],sessionIds:[sessionId],
  });
  const future=await rate(staff,"2026-11-01",50_000);
  expect(future).toBeTypeOf("string");
  expect((await resolver.resolve(staff,centerId,workDate)).amountMinor).toBe(62_500);
  const current=await rate(staff,"2026-10-20",30_000);
  expect(await resolver.resolve(staff,centerId,workDate)).toMatchObject({
   status:"READY",amountMinor:75_000,rateEntryId:current,
  });
 });
 it("uses latest Timekeeping correction while preserving recorded presence",async()=>{
  const before=await db.prepare("SELECT check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?")
   .bind(sessionId).first<{check_in_at:string;check_out_at:string}>();
  const correctionId=createCanonicalId<"timekeeping_correction">();
  await db.prepare("INSERT INTO workforce_timekeeping_corrections"+
   "(id,timekeeping_session_id,correction_type,reason,original_facts_json,corrected_check_in_at,"+
   "corrected_check_out_at,created_by_user_id,supersedes_correction_id,created_at)"+
   " VALUES(?,?,'CHECK_IN_AT',?,?,?,?,?,NULL,?)")
   .bind(correctionId,sessionId,"Manager confirmed a later arrival",
    JSON.stringify({checkInAt:before!.check_in_at,checkOutAt:before!.check_out_at,
      assignmentId:shiftId,workDate}),
    dateTime(workDate,"18:30"),before!.check_out_at,userId,createdAt).run();
  const after=await resolver.resolve(staff,centerId,workDate);
  expect(after).toMatchObject({
   paidMinutes:135,amountMinor:67_500,correctionIds:[correctionId],
  });
  const recorded=await db.prepare("SELECT check_in_at,check_out_at FROM workforce_timekeeping_sessions WHERE id=?")
   .bind(sessionId).first();
  expect(recorded).toEqual(before);
 });
 it("PAP-3182 classroom envelope excludes gaps and partial overlap; only outside time qualifies",()=>{
  const windows=[{startsLocal:workDate+"T18:00",endsLocal:workDate+"T19:00"},
    {startsLocal:workDate+"T20:00",endsLocal:workDate+"T21:00"}];
  const stamp=(s:string)=>Date.parse(dateTime(workDate,s));
  expect(()=>assertOutsideAssignmentEnvelope(windows,workDate,stamp("17:45"),stamp("18:00"))).not.toThrow();
  expect(()=>assertOutsideAssignmentEnvelope(windows,workDate,stamp("21:00"),stamp("21:15"))).not.toThrow();
  expect(()=>assertOutsideAssignmentEnvelope(windows,workDate,stamp("19:15"),stamp("19:45"))).toThrow();
  expect(()=>assertOutsideAssignmentEnvelope(windows,workDate,stamp("17:45"),stamp("18:01"))).toThrow();
  expect(()=>assertOutsideAssignmentEnvelope([],workDate,stamp("17:45"),stamp("18:00"))).toThrow();
 });
 it("PAP-3182 fails closed on custom-range overlap, open attendance, and a changed source snapshot",async()=>{
  const worker=await addStaff("PAP3182 Custom");
  const assignment=await shift(worker,workDate,"18:00","21:00","CUSTOM_RANGE");
  const session=await attendance(worker,assignment,workDate,"17:30",null);
  const source={staffId:worker,centerId,assignmentId:assignment,workDate};
  const a=Date.parse(dateTime(workDate,"17:35")),b=Date.parse(dateTime(workDate,"17:45"));
  await expect(assertExtraTimeSource(db,new PayrollSourceReadSet(),source,a,b)).rejects.toMatchObject({httpStatus:409});
  await db.prepare("UPDATE workforce_timekeeping_sessions SET status='CLOSED',check_out_at=?,close_mutation_id=?,updated_at=? WHERE id=?")
    .bind(dateTime(workDate,"21:30"),createCanonicalId<"workforce_mutation">(),createdAt,session).run();
  const observed=new PayrollSourceReadSet();
  await assertExtraTimeSource(db,observed,source,a,b);
  await expect(assertExtraTimeSource(db,new PayrollSourceReadSet(),source,b,Date.parse(dateTime(workDate,"18:05"))))
    .rejects.toMatchObject({httpStatus:409});
  await db.prepare("INSERT INTO workforce_timekeeping_corrections"+
    "(id,timekeeping_session_id,correction_type,reason,original_facts_json,corrected_check_in_at,"+
    "corrected_check_out_at,created_by_user_id,supersedes_correction_id,created_at)"+
    " VALUES(?,?,'CHECK_IN_AT',?,?,?,?,?,NULL,?)")
    .bind(createCanonicalId<"timekeeping_correction">(),session,"Corrected arrival after evidence review",
      JSON.stringify({checkInAt:dateTime(workDate,"17:30"),checkOutAt:dateTime(workDate,"21:30"),
        assignmentId:assignment,workDate}),
      dateTime(workDate,"17:50"),dateTime(workDate,"21:30"),userId,createdAt).run();
  await expect(db.batch(observed.assertions(db))).rejects.toThrow(/malformed JSON/i);
  await expect(assertExtraTimeSource(db,new PayrollSourceReadSet(),source,a,b)).rejects.toMatchObject({httpStatus:409});
 });
 it("adds disjoint shift assignment minutes without double counting or using shift rate",async()=>{
  const worker=await addStaff("PAP800 Split");
  await rate(worker,"2026-01-01",30_000);
  const morning=await shift(worker,workDate,"08:00","09:00");
  const evening=await shift(worker,workDate,"18:00","19:00");
  await attendance(worker,morning,workDate,"08:00","09:00");
  await attendance(worker,evening,workDate,"18:00","19:00");
  const row=await resolver.resolve(worker,centerId,workDate);
  expect(row).toMatchObject({status:"READY",paidMinutes:120,amountMinor:60_000});
  expect(row.assignmentIds).toHaveLength(2);
 });
 it("blocks OPEN check-outs and orphan Timekeeping instead of emitting zero salary",async()=>{
  const worker=await addStaff("PAP800 Pending");
  await rate(worker,"2026-01-01",25_000);
  const assignment=await shift(worker,workDate,"18:00","21:00");
  await attendance(worker,assignment,workDate,"18:00",null);
  expect(await resolver.resolve(worker,centerId,workDate))
   .toMatchObject({status:"PENDING_CHECKOUT",amountMinor:null});
  const orphan=await addStaff("PAP800 Orphan");
  await rate(orphan,"2026-01-01",25_000);
  await attendance(orphan,null,workDate,"18:00","19:00");
  expect(await resolver.resolve(orphan,centerId,workDate))
   .toMatchObject({status:"NO_ASSIGNMENT",amountMinor:null});
 });
 it("PAP-1956 observed calculator uses identical results and rejects changed effective rate",async()=>{
  const worker=await addStaff("PAP1956 Observed");
  await rate(worker,"2026-01-01",25_000);
  const assignment=await shift(worker,workDate,"18:00","19:00");
  await attendance(worker,assignment,workDate,"18:00","19:00");
  const readSet=new PayrollSourceReadSet();
  const observed=await new WorkforceDailySalaryResolver(db,readSet).resolve(worker,centerId,workDate);
  expect(observed).toEqual(await resolver.resolve(worker,centerId,workDate));
  expect(observed.amountMinor).toBe(25_000);
  const fresh=await db.batch(readSet.assertions(db));
  expect(fresh).toHaveLength(5);
  for(const result of fresh)expect(result.results).toEqual([{guard_ok:1}]);
  await rate(worker,"2026-11-01",40_000);
  await expect(db.batch(readSet.assertions(db))).resolves.toHaveLength(5);
  await rate(worker,workDate,30_000);
  await expect(db.batch(readSet.assertions(db))).rejects.toThrow(/malformed JSON/i);
  expect((await resolver.resolve(worker,centerId,workDate)).amountMinor).toBe(30_000);
 });

 it("PAP-1956 range salary projection matches canonical sparse days across a 366-day span",async()=>{
  const worker=await addStaff("PAP1956 Range salary");
  await rate(worker,"2025-12-01",25_000);
  await rate(worker,"2026-07-01",30_000);
  await rate(worker,"2027-02-01",99_000);
  const dates=["2026-01-01","2026-07-01","2027-01-01"];
  const first=await shift(worker,dates[0]!,"18:00","19:00");
  await attendance(worker,first,dates[0]!,"18:00","19:00");
  const second=await shift(worker,dates[1]!,"18:00","19:00");
  await attendance(worker,null,dates[2]!,"18:00","19:00");
  await attendance(worker,second,dates[1]!,"18:00",null);
  const observed=new PayrollSourceReadSet();
  const range=await new WorkforceDailySalaryResolver(db,observed).resolveRange(worker,centerId,dates[0]!,dates[2]!,dates);
  expect(range).toEqual(await Promise.all(dates.map(d=>resolver.resolve(worker,centerId,d))));
  expect(range.map(d=>d.status)).toEqual(["READY","PENDING_CHECKOUT","NO_ASSIGNMENT"]);
  expect(range[0]?.amountMinor).toBe(25_000);
  expect(observed.assertions(db)).toHaveLength(6);
  for(const result of await db.batch(observed.assertions(db)))expect(result.results).toEqual([{guard_ok:1}]);
  await rate(worker,"2027-03-01",100_000);
  await expect(db.batch(observed.assertions(db))).resolves.toHaveLength(6);
  await rate(worker,"2026-01-01",27_000);
  await expect(db.batch(observed.assertions(db))).rejects.toThrow(/malformed JSON/i);
 });

 it("PAP-1956 dense 366-day salary range keeps one bounded source set",async()=>{
  const worker=await addStaff("PAP1956 Dense range");
  await rate(worker,"2025-12-01",25_000);
  await rate(worker,"2026-07-01",30_000);
  const dates=Array.from({length:366},(_,i)=>new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10));
  // Every date has a valid assignment and completed session; no concurrent OPEN rows.
  for(const date of dates){
   const assignment=await shift(worker,date,"18:00","19:00");
   await attendance(worker,assignment,date,"18:00","19:00");
  }
  const started=Date.now(),readSet=new PayrollSourceReadSet();
  const range=await new WorkforceDailySalaryResolver(db,readSet).resolveRange(worker,centerId,dates[0]!,dates.at(-1)!,dates);
  expect(range).toHaveLength(366);
  expect(range.every(r=>r.status==="READY"&&r.paidMinutes===60)).toBe(true);
  expect(range.every(r=>r.amountMinor===(r.workDate<"2026-07-01"?25_000:30_000))).toBe(true);
  for(const i of [0,180,181,364,365])expect(range[i]).toEqual(await resolver.resolve(worker,centerId,dates[i]!));
  const assertions=readSet.assertions(db);
  expect(assertions).toHaveLength(6);
  for(const result of await db.batch(assertions))expect(result.results).toEqual([{guard_ok:1}]);
  console.log("PAP1956_DENSE_RANGE_LOCAL",range.length,"assertions",assertions.length,"elapsed_ms",Date.now()-started);
  await rate(worker,"2026-10-01",32_000);
  await expect(db.batch(assertions)).rejects.toThrow(/malformed JSON/i);
 },120_000);
});
