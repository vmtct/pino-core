import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, AccessScopeType } from "../src/modules/access-control/domain/types";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { CalendarExclusionService } from "../src/modules/delivery/application/calendar-exclusion-service";
import { LearningSpaceService } from "../src/modules/delivery/application/learning-space-service";
import { RunningClassService } from "../src/modules/delivery/application/running-class-service";
import { ClassroomRosterInclusionService } from "../src/modules/participation/application/classroom-roster-inclusion-service";
import type { CanonicalId } from "../src/platform/ids/canonical-id";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeTosLearningAsPrincipal } from "../src/transport/tos/tos-transport";

const db = env.DB;
const at = "2026-09-01T10:00:00.000Z";
const day = "2026-09-02";
const ctx = () => createRequestContext("development");
const paths = new PathProgramService(db);
const spaces = new LearningSpaceService(db);
const classes = new RunningClassService(db);
const rosterService = new ClassroomRosterInclusionService(db);
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const init = await ensureFounderBootstrap(db,ctx(),"pap798-founder@pino.invalid");
  await ensurePermissionRegistry(db,ctx());
  access = new AccessService(db);
  founder = {
    userId: init.founderUserId, staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: "local-password:" + init.founderUserId,
    email: init.normalizedEmail,
  };
});

interface Fixture {
  centerId: CanonicalId<"center">;
  pathId: CanonicalId<"path_program">;
  classId: CanonicalId<"running_class">;
  studentId: CanonicalId<"student_profile">;
  actorId: CanonicalId<"access_user">;
}
function unique(s: string) { return s + "-" + createCanonicalId().slice(-8); }

async function fixture(label: string): Promise<Fixture> {
  const centerId = createCanonicalId<"center">(),actorId=createCanonicalId<"access_user">();
  await db.batch([
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(centerId, unique(label), label, at, at),
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
      .bind(actorId,at,at),
  ]);
  const pathId = (await paths.create(ctx(),{
    code:unique(label + "-path"),displayName: "PAP798 " + label,
  })).id;
  const spaceId = (await spaces.create(ctx(),{
    centerId,code:unique(label + "-space"),displayName:"Classroom",
    optimalConcurrentCapacity: 10,hardConcurrentCapacity: 15,
  })).id;
  const classId = (await classes.create(ctx(),{
    centerId,pathProgramId:pathId,learningSpaceId:spaceId,
    operationalName:"PAP798 Wednesday",weekdayIso:3,
    windowStartsLocal:"18:00",windowEndsLocal:"20:00",
    deliveryTopology:"FIXED_COHORT",
    optimalConcurrentCapacity:10,hardConcurrentCapacity:15,
  })).id;
  const studentId = createCanonicalId<"student_profile">();
  await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,'Outside-schedule Student',2018,6,'YEAR_MONTH','ACTIVE',?,?,1)")
    .bind(studentId,at,at).run();
  return {centerId,pathId,classId,studentId,actorId};
}

async function user(
  label:string,perms:string[],scopeId: CanonicalId | null,
  scopeType:AccessScopeType = "CENTER",
){
  const staffMemberId=createCanonicalId<"staff_member">();
  const userId=createCanonicalId<"access_user">();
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
  const principal:AccessPrincipal={
    userId,staffMemberId,externalProvider:"local_password",
    externalSubject:"local-password:"+userId,email,
  };
  return principal;
}
function command(f:Fixture,key:string,extra:Record<string,unknown>={}) {
  return {
    method:"POST",path:"classroom/roster-inclusions",
    idempotencyKey:key,
    body:{
      centerId:f.centerId,runningClassId:f.classId,localDate:day,
      studentProfileId:f.studentId,...extra,
    },
  };
}
function projected(f:Fixture) {
  return {method:"GET",path:"classroom/day",body:{centerId:f.centerId,localDate:day}};
}
async function count(table:string){
  if(!["sessions","attendance_records","classroom_diaries","student_visits","classroom_roster_inclusions"].includes(table))
    throw Error("unexpected table");
  const row=await db.prepare("SELECT COUNT(*) AS n FROM "+table).first<{n:number}>();
  return row?.n ?? 0;
}
async function auditCount(id:string){
  const row=await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action='classroom.roster_inclusion_added' AND subject_id=?")
    .bind(id).first<{n:number}>();
  return row?.n??0;
}

describe("PAP-798 — TOS Core roster inclusion independent of Session",()=>{
  it("persists immediately and projects the same learner to another authenticated staff device",async()=>{
    const f=await fixture("pap798-readback");
    const teacher=await user("pap798-teacher",["session.evidence.submit"],f.centerId);
    const reader=await user("pap798-reader",["session.roster.view"],f.centerId);
    const sessionBefore=await count("sessions"),attendanceBefore=await count("attendance_records"),
      diaryBefore=await count("classroom_diaries"),visitsBefore=await count("student_visits");
    const addition=await executeTosLearningAsPrincipal(env,command(f,unique("first"),{
      reason:"Unexpected learner arrived",addedByUserId:createCanonicalId(),
    }),teacher);
    expect(addition.status).toBe(201);
    const inserted=(addition.body as {data:{id:string;addedByUserId:string;studentProfileId:string}}).data;
    expect(inserted).toMatchObject({
      addedByUserId:teacher.userId,studentProfileId:f.studentId,
    });
    expect(await auditCount(inserted.id)).toBe(1);
    const other=await executeTosLearningAsPrincipal(env,projected(f),reader);
    expect(other.status).toBe(200);
    const lesson=(other.body as {data:{occurrences:Array<{
      teachingContextKey:string;roster:Array<{studentProfileId:string;planned:boolean;includedManually:boolean}>;
      expectedRoster:unknown[];manualRosterInclusions:Array<{id:string}>;
    }>}}).data.occurrences[0];
    expect(lesson?.teachingContextKey).toBe(f.classId + ":" + day);
    expect(lesson?.expectedRoster).toEqual([]);
    expect(lesson?.roster).toEqual([expect.objectContaining({
      studentProfileId:f.studentId,planned:false,includedManually:true,
    })]);
    expect(lesson?.manualRosterInclusions).toEqual([expect.objectContaining({id:inserted.id})]);
    expect(await count("sessions")).toBe(sessionBefore);
    expect(await count("attendance_records")).toBe(attendanceBefore);
    expect(await count("classroom_diaries")).toBe(diaryBefore);
    expect(await count("student_visits")).toBe(visitsBefore);
    const consume=await db.prepare("SELECT COUNT(*) AS n FROM service_unit_movements WHERE movement_type='CONSUME'").first<{n:number}>();
    expect(consume?.n).toBe(0);
  });

  it("de-duplicates a learner who is both enrolled and manually included",async()=>{
    const f=await fixture("pap798-dedup");
    const subscriptionId=createCanonicalId<"subscription">();
    const enrollmentId=createCanonicalId<"enrollment">();
    const dateAt=new Date().toISOString();
    await db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT','2026-09-01',2,?,?,1)")
      .bind(subscriptionId,f.studentId,f.pathId,dateAt,dateAt).run();
    await db.prepare("INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',12,?)")
      .bind(createCanonicalId(),subscriptionId,dateAt).run();
    await db.prepare("INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,'2026-09-01',?,?,?,1)")
      .bind(enrollmentId,subscriptionId,f.classId,createCanonicalId(),dateAt,dateAt).run();
    await db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=version+1 WHERE id=?")
      .bind(dateAt,dateAt,subscriptionId).run();
    const teacher=await user("pap798-dedup-teacher",["session.roster.view","session.evidence.submit"],f.centerId);
    const added=await executeTosLearningAsPrincipal(env,command(f,unique("dedup")),teacher);
    expect(added.status).toBe(201);
    const view=await executeTosLearningAsPrincipal(env,projected(f),teacher);
    expect(view.status).toBe(200);
    const instance=(view.body as {data:{occurrences:Array<{
      expectedRoster:Array<{studentProfileId:string}>;
      manualRosterInclusions:Array<{studentProfileId:string}>;
      roster:Array<{studentProfileId:string;planned:boolean;includedManually:boolean;
        expectedSources:Array<{id:string}>}>;
    }>}}).data.occurrences[0]!;
    expect(instance.expectedRoster).toHaveLength(1);
    expect(instance.manualRosterInclusions).toHaveLength(1);
    expect(instance.roster).toEqual([expect.objectContaining({
      studentProfileId:f.studentId,planned:true,includedManually:true,
      expectedSources:[expect.objectContaining({id:enrollmentId})],
    })]);
  });

  it("retries idempotently and rejects reuse of a key with changed data",async()=>{
    const f=await fixture("pap798-replay"),teacher=await user("pap798-replay-actor",["session.evidence.submit"],f.centerId);
    const key=unique("replay"),req=command(f,key,{reason:"Teacher added student"});
    const first=await executeTosLearningAsPrincipal(env,req,teacher);
    const second=await executeTosLearningAsPrincipal(env,req,teacher);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    const id=(first.body as {data:{id:string}}).data.id;
    const alternate=await executeTosLearningAsPrincipal(env,command(f,unique("alt"),{reason:"Duplicate natural request"}),teacher);
    expect((alternate.body as {data:{id:string}}).data.id).toBe(id);
    const changed=await executeTosLearningAsPrincipal(env,command(f,key,{reason:"Different request"}),teacher);
    expect(changed.status).toBe(409);
    expect(await auditCount(id)).toBe(1);
    expect((await rosterService.list(f.classId,day))).toHaveLength(1);
  });

  it("accepts concurrent teachers on the same occurrence without duplicate truth",async()=>{
    const f=await fixture("pap798-race");
    const a=await user("pap798-race-a",["session.evidence.submit"],f.centerId);
    const b=await user("pap798-race-b",["session.evidence.submit"],f.centerId);
    const answers=await Promise.all([
      executeTosLearningAsPrincipal(env,command(f,unique("race-a")),a),
      executeTosLearningAsPrincipal(env,command(f,unique("race-b")),b),
    ]);
    expect(answers.map(x=>x.status)).toEqual([201,201]);
    const ids=answers.map(x=>(x.body as {data:{id:string}}).data.id);
    expect(ids[0]).toBe(ids[1]);
    expect(await auditCount(ids[0]!)).toBe(1);
    expect(await rosterService.list(f.classId,day)).toHaveLength(1);
  });

  it("enforces actual class Center/Path privileges and refuses body Center spoofing",async()=>{
    const f=await fixture("pap798-acl"),other=await fixture("pap798-other");
    const wrong=await user("pap798-wrong-center",["session.evidence.submit"],other.centerId);
    const right=await user("pap798-right-center",["session.evidence.submit"],f.centerId);
    expect((await executeTosLearningAsPrincipal(env,command(f,unique("wrong")),wrong)).status).toBe(403);
    expect((await executeTosLearningAsPrincipal(env,command(f,unique("spoof"),{centerId:other.centerId}),right)).status).toBe(404);
    const pathTeacher=await user("pap798-path-teacher",["session.evidence.submit"],f.pathId,"PATH");
    expect((await executeTosLearningAsPrincipal(env,command(f,unique("path-ok")),pathTeacher)).status).toBe(201);
    expect(await rosterService.list(f.classId,day)).toHaveLength(1);
    const noPermission=await user("pap798-no-permission",["session.roster.view"],f.centerId);
    expect((await executeTosLearningAsPrincipal(env,command(f,unique("read-only")),noPermission)).status).toBe(403);
  });

  it("returns 403 for unauthorized Center day read, without exposing another Center",async()=>{
    const f=await fixture("pap798-read-acl"),other=await fixture("pap798-read-other");
    const reader=await user("pap798-scoped-reader",["session.roster.view"],f.centerId);
    const denied=await executeTosLearningAsPrincipal(env,projected(other),reader);
    expect(denied.status).toBe(403);
    const missing=await user("pap798-day-denied",["student.arrival.manage"],f.centerId);
    expect((await executeTosLearningAsPrincipal(env,projected(f),missing)).status).toBe(403);
  });

  it("filters the day roster by actual Path grants without leaking a different Path",async()=>{
    const f=await fixture("pap798-path-read");
    const otherPathId=(await paths.create(ctx(),{
      code:unique("pap798-second-path"),displayName:"Other Path",
    })).id;
    const otherSpace=(await spaces.create(ctx(),{
      centerId:f.centerId,code:unique("pap798-other-space"),displayName:"Other room",
      optimalConcurrentCapacity:10,hardConcurrentCapacity:15,
    })).id;
    const otherClassId=(await classes.create(ctx(),{
      centerId:f.centerId,pathProgramId:otherPathId,learningSpaceId:otherSpace,
      operationalName:"Other Path Wednesday",weekdayIso:3,
      windowStartsLocal:"18:00",windowEndsLocal:"20:00",
      deliveryTopology:"FIXED_COHORT",
      optimalConcurrentCapacity:10,hardConcurrentCapacity:15,
    })).id;
    const pathTeacher=await user("pap798-allowed-path",["session.evidence.submit"],f.pathId,"PATH");
    const otherTeacher=await user("pap798-other-path",["session.evidence.submit"],otherPathId,"PATH");
    const first=await executeTosLearningAsPrincipal(env,command(f,unique("path-a")),pathTeacher);
    expect(first.status).toBe(201);
    const second=await executeTosLearningAsPrincipal(env,{
      method:"POST",path:"classroom/roster-inclusions",idempotencyKey:unique("path-b"),
      body:{centerId:f.centerId,runningClassId:otherClassId,localDate:day,studentProfileId:f.studentId},
    },otherTeacher);
    expect(second.status).toBe(201);
    const response=await executeTosLearningAsPrincipal(env,projected(f),pathTeacher);
    expect(response.status).toBe(200);
    const rows=(response.body as {data:{occurrences:Array<{
      runningClassId:string;roster:Array<{studentProfileId:string}>;
    }>}}).data.occurrences;
    expect(rows.map(row=>row.runningClassId)).toEqual([f.classId]);
    expect(rows[0]?.roster.map(row=>row.studentProfileId)).toEqual([f.studentId]);
    const otherResponse=await executeTosLearningAsPrincipal(env,projected(f),otherTeacher);
    expect(otherResponse.status).toBe(200);
    const otherRows=(otherResponse.body as {data:{occurrences:Array<{runningClassId:string}>}}).data.occurrences;
    expect(otherRows.map(row=>row.runningClassId)).toEqual([otherClassId]);
  });

  it("rejects holiday/excluded occurrences and inactive students",async()=>{
    const f=await fixture("pap798-holiday");
    const teacher=await user("pap798-holiday-actor",["session.evidence.submit"],f.centerId);
    await new CalendarExclusionService(db).create(ctx(),{
      centerId:f.centerId,
      scope:{type:"HOUSE",pathProgramId:null,runningClassId:null},
      startsOnLocalDate:day,endsBeforeLocalDate:"2026-09-03",
      reason:"PUBLIC_HOLIDAY",createdByUserId:f.actorId,
    });
    const closed=await executeTosLearningAsPrincipal(env,command(f,unique("closed")),teacher);
    expect(closed.status).toBe(409);
    const f2=await fixture("pap798-inactive");
    const actor2=await user("pap798-inactive-actor",["session.evidence.submit"],f2.centerId);
    await db.prepare("UPDATE student_profiles SET status='ARCHIVED' WHERE id=?").bind(f2.studentId).run();
    const archived=await executeTosLearningAsPrincipal(env,command(f2,unique("inactive")),actor2);
    expect(archived.status).toBe(400);
    expect(await rosterService.list(f.classId,day)).toHaveLength(0);
    expect(await rosterService.list(f2.classId,day)).toHaveLength(0);
  });

  it("keeps manual addition immutable, with no enrollment or consumption implication",async()=>{
    const f=await fixture("pap798-immutable");
    const teacher=await user("pap798-immutable-actor",["session.evidence.submit"],f.centerId);
    const r=await executeTosLearningAsPrincipal(env,command(f,unique("immutable")),teacher);
    const id=(r.body as {data:{id:string}}).data.id;
    await expect(db.prepare("UPDATE classroom_roster_inclusions SET reason='Incorrect' WHERE id=?").bind(id).run())
      .rejects.toThrow(/CLASSROOM_ROSTER_INCLUSION_IMMUTABLE/);
    await expect(db.prepare("DELETE FROM classroom_roster_inclusions WHERE id=?").bind(id).run())
      .rejects.toThrow(/CLASSROOM_ROSTER_INCLUSION_IMMUTABLE/);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE running_class_id=?").bind(f.classId).first<{n:number}>())?.n).toBe(0);
    expect(await auditCount(id)).toBe(1);
  });
});

describe("PAP-2917 — class-authorized Pathway Student directory",()=>{
  it("checks the actual class, occurrence and teacher, then reflects durable membership",async()=>{
    const f=await fixture("p2917-class");
    const other=await fixture("p2917-other");
    const teacher=await user("p2917-teacher",["session.evidence.submit"],f.centerId);
    const reader=await user("p2917-reader",["session.roster.view"],f.centerId);
    const find=(actor:AccessPrincipal,extra:Record<string,unknown>={})=>
      executeTosLearningAsPrincipal(env,{
        method:"GET",path:"classroom/roster-candidates",
        body:{projection:"PATHWAY_STUDENTS",centerId:f.centerId,runningClassId:f.classId,
          localDate:day,query:"outside-schedule",...extra},
      },actor);
    expect((await find(reader)).status).toBe(403);
    expect((await find(teacher,{centerId:other.centerId})).status).toBe(404);
    expect((await find(teacher,{centerId:other.centerId,runningClassId:other.classId})).status).toBe(403);
    expect((await find(teacher,{localDate:"2026-09-03"})).status).toBe(404);
    expect((await find(teacher,{query:"  "})).status).toBe(400);
    expect((await find(teacher,{offset:-1})).status).toBe(400);
    const check=async(canAdd:boolean)=>{
      const response=await find(teacher);
      expect(response.status).toBe(200);
      const data=(response.body as {data:{items:Array<{id:string}>}}).data;
      expect(data.items.find(item=>item.id===f.studentId)).toEqual({
        kind:"STUDENT",id:f.studentId,name:"Outside-schedule Student",age:null,gender:null,canAdd,
      });
    };
    const before=await count("classroom_roster_inclusions");
    await check(true);
    expect(await count("classroom_roster_inclusions")).toBe(before);
    expect((await executeTosLearningAsPrincipal(env,command(f,unique("p2917")),teacher)).status).toBe(201);
    await check(false);
  });
  it("continues after an empty window and finds an unenrolled student by accentless name",async()=>{
    const f=await fixture("p2917-window");
    const teacher=await user("p2917-window-teacher",["session.evidence.submit"],f.centerId);
    const ids=Array.from({length:257},()=>createCanonicalId<"student_profile">()).sort();
    const target=ids[256]!;
    const insert=db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)");
    for(let i=0;i<ids.length;i+=32){
      await db.batch(ids.slice(i,i+32).map(id=>
        insert.bind(id,id===target?"Đỗ Ánh P2917":"Window filler",at,at)));
    }
    const page=async(offset:number)=>{
      const response=await executeTosLearningAsPrincipal(env,{
        method:"GET",path:"classroom/roster-candidates",
        body:{projection:"PATHWAY_STUDENTS",centerId:f.centerId,runningClassId:f.classId,
          localDate:day,query:"do anh p2917",offset},
      },teacher);
      expect(response.status).toBe(200);
      return (response.body as {data:{items:Array<{id:string}>,nextOffset:number|null}}).data;
    };
    const first=await page(0);
    expect(first.items).toEqual([]);
    expect(first.nextOffset).toBe(256);
    const second=await page(first.nextOffset!);
    expect(second.items).toEqual([expect.objectContaining({id:target,canAdd:true})]);
    expect(second.nextOffset).toBeNull();
    expect((await page(512)).items).toEqual([]);
  });
  it("admits inactive students once without reactivation or enrollment and hides archived profiles",async()=>{
    const f=await fixture("p2917-stopped");
    const teacher=await user("p2917-stopped-teacher",["session.evidence.submit"],f.centerId);
    const search=async()=>{
      let offset=0;
      for(;;){
        const response=await executeTosLearningAsPrincipal(env,{
          method:"GET",path:"classroom/roster-candidates",
          body:{projection:"PATHWAY_STUDENTS",centerId:f.centerId,runningClassId:f.classId,
            localDate:day,query:"outside-schedule",offset},
        },teacher);
        expect(response.status).toBe(200);
        const {items,nextOffset}=(response.body as {data:{items:Array<{id:string}>,nextOffset:number|null}}).data;
        const found=items.find(item=>item.id===f.studentId);
        if(found||nextOffset===null)return found;
        expect(nextOffset).toBeGreaterThan(offset);
        offset=nextOffset;
      }
    };
    await db.prepare("UPDATE student_profiles SET status='INACTIVE' WHERE id=?").bind(f.studentId).run();
    expect(await search()).toMatchObject({canAdd:true});
    const before=await count("classroom_roster_inclusions");
    const enrollments=()=>db.prepare("SELECT COUNT(*) AS n FROM enrollments").first<number>("n");
    const prior=await enrollments();
    const add=command(f,unique("stopped"));
    expect((await executeTosLearningAsPrincipal(env,add,teacher)).status).toBe(201);
    await executeTosLearningAsPrincipal(env,add,teacher);
    expect(await count("classroom_roster_inclusions")).toBe(before+1);
    expect(await search()).toMatchObject({canAdd:false});
    expect(await enrollments()).toBe(prior);
    expect(await db.prepare("SELECT status FROM student_profiles WHERE id=?").bind(f.studentId).first<string>("status")).toBe("INACTIVE");
    await db.prepare("UPDATE student_profiles SET status='ARCHIVED' WHERE id=?").bind(f.studentId).run();
    expect(await search()).toBeUndefined();
  });
});
