import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal,AccessScopeType } from "../src/modules/access-control/domain/types";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { CalendarExclusionService } from "../src/modules/delivery/application/calendar-exclusion-service";
import { LearningSpaceService } from "../src/modules/delivery/application/learning-space-service";
import { RunningClassService } from "../src/modules/delivery/application/running-class-service";
import { SessionFreeBookingRequestService } from "../src/modules/participation/application/session-free-booking-request-service";
import { createCanonicalId,type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeTosLearningAsPrincipal } from "../src/transport/tos/tos-transport";

const db=env.DB,day="2026-09-02",at="2026-09-01T10:00:00.000Z";
const ctx=()=>createRequestContext("development");
const paths=new PathProgramService(db),spaces=new LearningSpaceService(db),
  classes=new RunningClassService(db);
const booking=new SessionFreeBookingRequestService(db);
let access:AccessService,founder:AccessPrincipal;
const unique=(s:string)=>s+"-"+createCanonicalId().slice(-8);
beforeAll(async()=>{
 const init=await ensureFounderBootstrap(db,ctx(),"pap814-founder@pino.invalid");
 await ensurePermissionRegistry(db,ctx());
 access=new AccessService(db);
 founder={userId:init.founderUserId,staffMemberId:null,externalProvider:"local_password",
  externalSubject:"local-password:"+init.founderUserId,email:init.normalizedEmail};
});
interface Fixture{centerId:CanonicalId<"center">;pathId:CanonicalId<"path_program">;
 classId:CanonicalId<"running_class">;studentId:CanonicalId<"student_profile">;
 userId:CanonicalId<"access_user">}
async function fixture(label:string):Promise<Fixture>{
 const centerId=createCanonicalId<"center">(),userId=createCanonicalId<"access_user">();
 await db.batch([
  db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
   .bind(centerId,unique(label),label,at,at),
  db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
   .bind(userId,at,at),
 ]);
 const pathId=(await paths.create(ctx(),{
  code:unique(label+"-path"),displayName:"PAP-814 "+label,
 })).id;
 const spaceId=(await spaces.create(ctx(),{
  centerId,code:unique(label+"-space"),displayName:"Booking room",
  optimalConcurrentCapacity:8,hardConcurrentCapacity:12,
 })).id;
 const classId=(await classes.create(ctx(),{
  centerId,pathProgramId:pathId,learningSpaceId:spaceId,
  operationalName:"Wednesday booking class",weekdayIso:3,
  windowStartsLocal:"18:00",windowEndsLocal:"20:00",
  deliveryTopology:"FIXED_COHORT",optimalConcurrentCapacity:8,hardConcurrentCapacity:12,
 })).id;
 const studentId=createCanonicalId<"student_profile">();
 await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,'Learner',2019,5,'YEAR_MONTH','ACTIVE',?,?,1)")
  .bind(studentId,at,at).run();
 return{centerId,pathId,classId,studentId,userId};
}
async function user(label:string,perms:string[],scopeId:CanonicalId|null,
 scopeType:AccessScopeType="CENTER"):Promise<AccessPrincipal>{
 const staffMemberId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">();
 const email=unique(label)+"@pino.invalid";
 await db.batch([
  db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)")
   .bind(staffMemberId,label,email,at,at),
  db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
   .bind(userId,staffMemberId,at,at),
 ]);
 const role=await access.createRole(ctx(),founder,{
  roleKey:unique(label),displayName:label,permissionKeys:perms,
 });
 await access.assignRole(ctx(),founder,{userId,roleId:role,scopeType,scopeId});
 return{userId,staffMemberId,externalProvider:"local_password",
  externalSubject:"local-password:"+userId,email};
}
function request(f:Fixture,key:string,details:Record<string,unknown>={}){
 return{method:"POST",path:"classroom/booking-requests",idempotencyKey:key,
  body:{centerId:f.centerId,studentProfileId:f.studentId,targetRunningClassId:f.classId,
   targetLocalDate:day,basis:"MAKE_UP",reason:"Family booked a make-up day",...details}};
}
function list(f:Fixture){
 return{method:"GET",path:"classroom/booking-requests",
  body:{centerId:f.centerId,targetRunningClassId:f.classId,targetLocalDate:day}};
}
async function count(table:string){
 if(!["sessions","attendance_records","classroom_diaries","student_visits","classroom_booking_requests","enrollments","service_unit_movements"].includes(table))
  throw Error("Unexpected table");
 return(await db.prepare("SELECT COUNT(*) AS n FROM "+table).first<{n:number}>())?.n??0;
}
async function audits(id:string){
 return(await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE subject_id=? AND action='classroom.booking_requested'")
  .bind(id).first<{n:number}>())?.n??0;
}

describe("PAP-814 Session-free Booking REQUESTED intake",()=>{
 it("persists request for another authenticated teacher read; never materializes or bills",async()=>{
  const f=await fixture("pap814-read");
  const writer=await user("pap814-writer",["session.evidence.submit"],f.centerId);
  const reader=await user("pap814-reader",["session.roster.view"],f.centerId);
  const before={
   sessions:await count("sessions"),attendance:await count("attendance_records"),
   diary:await count("classroom_diaries"),visits:await count("student_visits"),
   movements:await count("service_unit_movements"),
  };
  const result=await executeTosLearningAsPrincipal(env,request(f,unique("req"),{
   requestedByUserId:createCanonicalId(), // spoofed client actor is ignored.
  }),writer);
  expect(result.status).toBe(201);
  const row=(result.body as {data:{id:string;requestedByUserId:string;status:string;
   targetTeachingContextKey:string}}).data;
  expect(row).toMatchObject({requestedByUserId:writer.userId,status:"REQUESTED",
   targetTeachingContextKey:f.classId+":"+day});
  expect(await audits(row.id)).toBe(1);
  const read=await executeTosLearningAsPrincipal(env,list(f),reader);
  expect(read.status).toBe(200);
  expect((read.body as {data:Array<{id:string}>}).data).toEqual([expect.objectContaining({id:row.id})]);
  expect(await count("sessions")).toBe(before.sessions);
  expect(await count("attendance_records")).toBe(before.attendance);
  expect(await count("classroom_diaries")).toBe(before.diary);
  expect(await count("student_visits")).toBe(before.visits);
  expect(await count("service_unit_movements")).toBe(before.movements);
 });

 it("deduplicates retry/race but refuses same-key different payload",async()=>{
  const f=await fixture("pap814-replay"),a=await user("pap814-replay-a",["session.evidence.submit"],f.centerId),
   b=await user("pap814-replay-b",["session.evidence.submit"],f.centerId);
  const key=unique("repeat");
  const first=await executeTosLearningAsPrincipal(env,request(f,key),a);
  const replay=await executeTosLearningAsPrincipal(env,request(f,key),a);
  expect(first.status).toBe(201);
  expect(replay.body).toEqual(first.body);
  const id=(first.body as {data:{id:string}}).data.id;
  const diff=await executeTosLearningAsPrincipal(env,request(f,key,{reason:"Completely different reason"}),a);
  expect(diff.status).toBe(409);
  const other=await executeTosLearningAsPrincipal(env,request(f,unique("second")),b);
  expect(other.status).toBe(201);
  expect((other.body as {data:{id:string}}).data.id).toBe(id);
  const incompatible=await executeTosLearningAsPrincipal(env,request(f,unique("third"),{basis:"PAID_EXTRA"}),b);
  expect(incompatible.status).toBe(409);
  expect(await audits(id)).toBe(1);
  expect(await booking.list(f.centerId,f.classId,day)).toHaveLength(1);
 });

 it("keeps one immutable request when two staff submit concurrently",async()=>{
  const f=await fixture("pap814-race");
  const first=await user("pap814-race-a",["session.evidence.submit"],f.centerId);
  const second=await user("pap814-race-b",["session.evidence.submit"],f.centerId);
  const [a,b]=await Promise.all([
   executeTosLearningAsPrincipal(env,request(f,unique("race-a")),first),
   executeTosLearningAsPrincipal(env,request(f,unique("race-b")),second),
  ]);
  expect([a.status,b.status]).toEqual([201,201]);
  const idA=(a.body as {data:{id:string}}).data.id;
  const idB=(b.body as {data:{id:string}}).data.id;
  expect(idA).toBe(idB);
  expect(await audits(idA)).toBe(1);
  expect(await booking.list(f.centerId,f.classId,day)).toHaveLength(1);
 });

 it("rejects cross-Center swap sources despite valid target authorization",async()=>{
  const f=await fixture("pap814-source-center");
  const other=await fixture("pap814-source-other");
  const teacher=await user("pap814-source-actor",["session.evidence.submit"],f.centerId);
  const attempt=await executeTosLearningAsPrincipal(env,request(f,unique("foreign-source"),{
   basis:"OCCURRENCE_SWAP",sourceRunningClassId:other.classId,
   sourceLocalDate:"2026-08-26",reason:"Swap from other Center",
  }),teacher);
  expect(attempt.status).toBe(400);
  expect(await booking.list(f.centerId,f.classId,day)).toHaveLength(0);
 });

 it("records the explicit source and target context of an OCCURRENCE_SWAP",async()=>{
  const f=await fixture("pap814-swap"),actor=await user("pap814-swap-actor",["session.evidence.submit"],f.centerId);
  const swap=await executeTosLearningAsPrincipal(env,request(f,unique("swap"),{
   basis:"OCCURRENCE_SWAP",reason:"Reschedule due to family travel",
   sourceRunningClassId:f.classId,sourceLocalDate:"2026-08-26",
  }),actor);
  expect(swap.status).toBe(201);
  const data=(swap.body as {data:{sourceTeachingContextKey:string;
   targetTeachingContextKey:string;basis:string}}).data;
  expect(data).toMatchObject({basis:"OCCURRENCE_SWAP",
   sourceTeachingContextKey:f.classId+":2026-08-26",
   targetTeachingContextKey:f.classId+":"+day});
 });

 it("rejects absent, identical and incompatible source occurrences",async()=>{
  const f=await fixture("pap814-source"),actor=await user("pap814-source-actor",["session.evidence.submit"],f.centerId);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("absent"),{basis:"OCCURRENCE_SWAP"}),actor)).status).toBe(400);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("identical"),{
   basis:"OCCURRENCE_SWAP",sourceRunningClassId:f.classId,sourceLocalDate:day,
  }),actor)).status).toBe(400);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("bad-day"),{
   basis:"OCCURRENCE_SWAP",sourceRunningClassId:f.classId,sourceLocalDate:"2026-08-25",
  }),actor)).status).toBe(409);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("non-swap"),{
   basis:"MAKE_UP",sourceRunningClassId:f.classId,sourceLocalDate:"2026-08-26",
  }),actor)).status).toBe(400);
 });

 it("fails closed on cancelled target class and inactive Student",async()=>{
  const f=await fixture("pap814-excluded"),actor=await user("pap814-excl-actor",["session.evidence.submit"],f.centerId);
  await new CalendarExclusionService(db).create(ctx(),{
   centerId:f.centerId,scope:{type:"HOUSE",pathProgramId:null,runningClassId:null},
   startsOnLocalDate:day,endsBeforeLocalDate:"2026-09-03",
   reason:"PUBLIC_HOLIDAY",createdByUserId:f.userId,
  });
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("exclude")),actor)).status).toBe(409);
  const active=await fixture("pap814-archived"),archiver=await user("pap814-active-check",["session.evidence.submit"],active.centerId);
  await db.prepare("UPDATE student_profiles SET status='ARCHIVED' WHERE id=?").bind(active.studentId).run();
  expect((await executeTosLearningAsPrincipal(env,request(active,unique("inactive")),archiver)).status).toBe(400);
 });

 it("requires resource-scoped actor and blocks center spoofing plus unauthorized reads",async()=>{
  const f=await fixture("pap814-acl"),other=await fixture("pap814-other");
  const allowed=await user("pap814-allowed",["session.evidence.submit","session.roster.view"],f.pathId,"PATH");
  const outsider=await user("pap814-outsider",["session.evidence.submit","session.roster.view"],other.centerId);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("outsider")),outsider)).status).toBe(403);
  expect((await executeTosLearningAsPrincipal(env,list(f),outsider)).status).toBe(403);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("spoof"),{centerId:other.centerId}),allowed)).status).toBe(404);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("valid")),allowed)).status).toBe(201);
  expect((await executeTosLearningAsPrincipal(env,list(f),allowed)).status).toBe(200);
 });

 it("does not accept an unrelated permission, unknown booking basis or blank reason",async()=>{
  const f=await fixture("pap814-invalid");
  const reader=await user("pap814-readonly",["session.roster.view"],f.centerId);
  const author=await user("pap814-author",["session.evidence.submit"],f.centerId);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("reader")),reader)).status).toBe(403);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("unknown"),{basis:"EXPLORE"}),author)).status).toBe(400);
  expect((await executeTosLearningAsPrincipal(env,request(f,unique("empty"),{reason:" "}),author)).status).toBe(400);
 });

 it("keeps persisted Booking request immutable and independent of Enrollment",async()=>{
  const f=await fixture("pap814-immutable"),actor=await user("pap814-immutable-actor",["session.evidence.submit"],f.centerId);
  const created=await executeTosLearningAsPrincipal(env,request(f,unique("immutable")),actor);
  expect(created.status).toBe(201);
  const id=(created.body as {data:{id:string}}).data.id;
  await expect(db.prepare("UPDATE classroom_booking_requests SET reason='Overwrite!' WHERE id=?")
   .bind(id).run()).rejects.toThrow(/CLASSROOM_BOOKING_REQUEST_IMMUTABLE/);
  await expect(db.prepare("DELETE FROM classroom_booking_requests WHERE id=?")
   .bind(id).run()).rejects.toThrow(/CLASSROOM_BOOKING_REQUEST_IMMUTABLE/);
  expect((await db.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE running_class_id=?")
   .bind(f.classId).first<{n:number}>())?.n).toBe(0);
  expect(await audits(id)).toBe(1);
 });
});
