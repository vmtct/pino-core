import "./helpers/enable-legacy-person-actor-fixture-views";
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { CalendarExclusionService } from "../src/modules/delivery/application/calendar-exclusion-service";
import { LearningSpaceService } from "../src/modules/delivery/application/learning-space-service";
import { RunningClassService } from "../src/modules/delivery/application/running-class-service";
import { SessionFreeClassroomTodayService } from "../src/modules/participation/application/session-free-classroom-today-service";
import type { CanonicalId } from "../src/platform/ids/canonical-id";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const svc = new SessionFreeClassroomTodayService(db);
const paths = new PathProgramService(db);
const spaces = new LearningSpaceService(db);
const classes = new RunningClassService(db);
const ctx = () => createRequestContext("development");
const asOf = () => new Date(Date.now() + 60_000).toISOString();
const day = "2026-09-02";

interface Fixture {
  centerId: CanonicalId<"center">;
  classId: CanonicalId<"running_class">;
  pathId: CanonicalId<"path_program">;
  userId: CanonicalId<"access_user">;
  spaceId: CanonicalId<"learning_space">;
}
async function fixture(prefix: string): Promise<Fixture> {
  const centerId = createCanonicalId<"center">();
  const userId = createCanonicalId<"access_user">();
  const stamp = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
      .bind(centerId, unique(prefix), prefix, stamp, stamp),
    db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
      .bind(userId, stamp, stamp),
  ]);
  const pathId = (await paths.create(ctx(), {
    code: unique(prefix + "-path"), displayName: "Path " + prefix,
  })).id;
  const spaceId = (await spaces.create(ctx(), {
    centerId, code: unique(prefix + "-space"), displayName: "Studio " + prefix,
    optimalConcurrentCapacity: 8, hardConcurrentCapacity: 12,
  })).id;
  const classId = (await classes.create(ctx(), {
    centerId, pathProgramId: pathId, learningSpaceId: spaceId,
    operationalName: "PINO Wednesday Studio", weekdayIso: 3,
    windowStartsLocal: "18:30", windowEndsLocal: "20:00",
    deliveryTopology: "FIXED_COHORT",
    optimalConcurrentCapacity: 8, hardConcurrentCapacity: 12,
  })).id;
  return { centerId, classId, pathId, userId, spaceId };
}
function unique(prefix: string) {
  return prefix + "-" + createCanonicalId().slice(-8);
}
async function student(name: string) {
  const id = createCanonicalId<"student_profile">();
  const at = new Date().toISOString();
  await db.prepare("INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,6,'YEAR_MONTH','ACTIVE',?,?,1)")
    .bind(id, name, at, at).run();
  return id;
}
async function subscribeAndEnroll(
  f: Fixture,
  studentId: CanonicalId<"student_profile">,
  { starts = "2026-09-01", enrollsFrom = "2026-09-01", endsBefore = null }:
  { starts?: string; enrollsFrom?: string; endsBefore?: string | null } = {},
) {
  const id = createCanonicalId<"subscription">();
  const enrollmentId = createCanonicalId<"enrollment">();
  const at = new Date().toISOString();
  await db.prepare("INSERT INTO subscriptions(id,student_profile_id,path_program_id,lifecycle,service_starts_on,weekly_session_commitment,created_at,updated_at,version) VALUES(?,?,?,'DRAFT',?,2,?,?,1)")
    .bind(id, studentId, f.pathId, starts, at, at).run();
  await db.prepare("INSERT INTO service_unit_movements(id,subscription_id,movement_type,quantity_delta,created_at) VALUES(?,?,'PURCHASED',12,?)")
    .bind(createCanonicalId<"service_unit_movement">(), id, at).run();
  await db.prepare("INSERT INTO enrollments(id,subscription_id,running_class_id,effective_from_local_date,effective_until_exclusive_local_date,seat_continuity_key,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,1)")
    .bind(enrollmentId, id, f.classId, enrollsFrom, endsBefore, createCanonicalId(), at, at).run();
  await db.prepare("UPDATE subscriptions SET lifecycle='ACTIVE',activated_at=?,updated_at=?,version=version+1 WHERE id=? AND lifecycle='DRAFT'")
    .bind(at, at, id).run();
  return { subscriptionId: id, enrollmentId };
}

describe("PAP-797 Session-free Classroom Today read foundation", () => {
  it("PAP-2917 Mission Pathway restricts a read to the selected recurring class",async()=>{
    const f=await fixture("mission");
    const input={centerId:f.centerId,localDate:day,asOfEffectiveInstant:asOf()};
    const full=await svc.projectDay(input);
    expect(full.occurrences).toHaveLength(1);
    expect(await svc.projectDay(input,f.classId)).toEqual(full);
    const absent=await svc.projectDay(input,createCanonicalId<"running_class">());
    expect(absent.occurrences).toHaveLength(0);
  });

  it("projects a recurring class and its local/UTC time with zero Sessions", async () => {
    const f = await fixture("pap797-day");
    const before = await db.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>();
    const projected = await svc.projectDay({ centerId: f.centerId, localDate: day, asOfEffectiveInstant: asOf() });
    expect(projected.timeZone).toBe("Asia/Ho_Chi_Minh");
    expect(projected.occurrences).toHaveLength(1);
    expect(projected.occurrences[0]).toMatchObject({
      runningClassId: f.classId,
      teachingContextKey: f.classId + ":" + day,
      rosterCoverage: "ENROLLMENTS_AND_GRACE_ONLY",
      occurrence: {
        status: "PROJECTED",
        utcInterval: { startsAt: "2026-09-02T11:30:00.000Z", endsAt: "2026-09-02T13:00:00.000Z" },
      },
    });
    expect(projected.diagnostics).toEqual(["BOOKINGS_AND_SWAPS_REQUIRE_SESSION_RETIREMENT"]);
    const after = await db.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });

  it("keeps scheduled weekdays as expectation, not a hard attendee or usage rule", async () => {
    const f = await fixture("pap797-roster");
    const learner = await student("Learner planned Wednesday");
    const enrolled = await subscribeAndEnroll(f, learner);
    const onWednesday = await svc.projectDay({ centerId: f.centerId, localDate: day, asOfEffectiveInstant: asOf() });
    expect(onWednesday.occurrences[0]?.roster[0]).toMatchObject({ age: 8 });
    expect(onWednesday.occurrences[0]?.roster[0]).not.toHaveProperty("birth_year");
    expect(onWednesday.occurrences[0]?.expectedRoster).toEqual([{
      status: "CANDIDATE", studentProfileId: learner, studentDisplayName: "Learner planned Wednesday",
      sources: [{ kind: "ENROLLMENT", id: enrolled.enrollmentId,
        subscriptionId: enrolled.subscriptionId, enrollmentId: enrolled.enrollmentId }],
    }]);
    const tuesday = await svc.projectDay({ centerId: f.centerId, localDate: "2026-09-01", asOfEffectiveInstant: asOf() });
    expect(tuesday.occurrences).toHaveLength(0);
    // Being absent from expected Tuesday roster does NOT prohibit real attendance
    // or write any unit-consumption movement.
    const consumed = await db.prepare("SELECT COUNT(*) AS n FROM service_unit_movements WHERE movement_type='CONSUME' AND subscription_id=?")
      .bind(enrolled.subscriptionId).first<{ n: number }>();
    expect(consumed?.n).toBe(0);
  });

  it("excludes paused and inactive students and respects exclusive enrollment ranges", async () => {
    const f = await fixture("pap797-effective");
    const active = await student("Planned and active");
    const paused = await student("Paused this Wednesday");
    const ended = await student("Ended before this Wednesday");
    const archived = await student("Archived learner");
    const waiting = await student("Starts tomorrow");
    await subscribeAndEnroll(f, active);
    const pauseSub = await subscribeAndEnroll(f, paused);
    await subscribeAndEnroll(f, ended, { endsBefore: day });
    await subscribeAndEnroll(f, archived);
    await subscribeAndEnroll(f, waiting, { starts: "2026-09-03", enrollsFrom: "2026-09-01" });
    await db.prepare("UPDATE student_profiles SET status='ARCHIVED' WHERE id=?").bind(archived).run();
    await db.prepare("INSERT INTO subscription_pauses(id,subscription_id,starts_on_local_date,ends_before_local_date,reason_code,created_at,version) VALUES(?,?,?,?,'FAMILY_BREAK',?,1)")
      .bind(createCanonicalId(), pauseSub.subscriptionId, day, "2026-09-09", new Date().toISOString()).run();
    const projected = await svc.projectDay({ centerId: f.centerId, localDate: day, asOfEffectiveInstant: asOf() });
    expect(projected.occurrences[0]?.expectedRoster.map(x => x.studentProfileId)).toEqual([active]);
  });

  it("surfaces excluded classes and never creates expected roster for a closed class", async () => {
    const f = await fixture("pap797-calendar");
    await new CalendarExclusionService(db).create(ctx(), {
      centerId: f.centerId,
      scope: { type: "HOUSE", pathProgramId: null, runningClassId: null },
      startsOnLocalDate: day, endsBeforeLocalDate: "2026-09-03",
      reason: "PUBLIC_HOLIDAY", createdByUserId: f.userId,
    });
    const projected = await svc.projectDay({ centerId: f.centerId, localDate: day, asOfEffectiveInstant: asOf() });
    expect(projected.occurrences).toHaveLength(0);
    expect(projected.suppressed).toEqual([expect.objectContaining({
      runningClassId: f.classId, status: "EXCLUDED", teachingContextKey: f.classId + ":" + day,
      exclusionIds: [expect.any(String)],
    })]);
  });

  it("scopes classes to the requested Center and refuses invented Center data", async () => {
    const f = await fixture("pap797-isolation");
    const other = await fixture("pap797-isolation-other");
    const same = await svc.projectDay({ centerId: f.centerId, localDate: day, asOfEffectiveInstant: asOf() });
    expect(same.occurrences.map(row => row.runningClassId)).toEqual([f.classId]);
    expect(same.occurrences.some(x => x.runningClassId === other.classId)).toBe(false);
    await expect(svc.projectDay({
      centerId: createCanonicalId<"center">(), localDate: day, asOfEffectiveInstant: asOf(),
    })).rejects.toMatchObject({ httpStatus: 404 });
  });
  it("projects authorized renewal grace without requiring an active predecessor Subscription", async () => {
    const f = await fixture("pap797-grace");
    const learner = await student("Grace eligible learner");
    const prior = await subscribeAndEnroll(f, learner);
    const at = new Date().toISOString();
    await db.prepare("UPDATE subscriptions SET lifecycle='SUPERSEDED',superseded_at=?,updated_at=?,version=version+1 WHERE id=? AND lifecycle='ACTIVE'")
      .bind(at, at, prior.subscriptionId).run();
    const graceId = createCanonicalId();
    await db.prepare("INSERT INTO renewal_grace_authorizations(id,student_profile_id,path_program_id,predecessor_subscription_id,valid_from_local_date,valid_until_exclusive_local_date,max_occurrences,reason,authorized_by_user_id,created_at) VALUES(?,?,?,?,?,?,2,'Founder-authorized grace',?,?)")
      .bind(graceId, learner, f.pathId, prior.subscriptionId, day, "2026-09-09", f.userId, at).run();
    const projected = await svc.projectDay({ centerId: f.centerId, localDate: day, asOfEffectiveInstant: asOf() });
    expect(projected.occurrences[0]?.expectedRoster).toEqual([expect.objectContaining({
      studentProfileId: learner, status: "CANDIDATE",
      sources: [{ kind: "RENEWAL_GRACE", id: graceId,
        subscriptionId: prior.subscriptionId, enrollmentId: prior.enrollmentId }],
    })]);
  });

  it("surfaces concurrent entitlement-source ambiguity instead of guessing a student placement", async () => {
    const f = await fixture("pap797-conflict");
    const learner = await student("Conflicting sources");
    const enrolled = await subscribeAndEnroll(f, learner);
    const graceId = createCanonicalId();
    await db.prepare("INSERT INTO renewal_grace_authorizations(id,student_profile_id,path_program_id,predecessor_subscription_id,valid_from_local_date,valid_until_exclusive_local_date,max_occurrences,reason,authorized_by_user_id,created_at) VALUES(?,?,?,?,?,?,2,'Overlapping input, must be flagged',?,?)")
      .bind(graceId, learner, f.pathId, enrolled.subscriptionId, day, "2026-09-09", f.userId, new Date().toISOString()).run();
    const projected = await svc.projectDay({ centerId: f.centerId, localDate: day, asOfEffectiveInstant: asOf() });
    const candidate = projected.occurrences[0]?.expectedRoster[0];
    expect(candidate?.status).toBe("CONFLICT");
    expect(candidate?.studentProfileId).toBe(learner);
    expect(candidate?.sources.map(source => [source.kind, source.id])).toEqual([
      ["ENROLLMENT", enrolled.enrollmentId],
      ["RENEWAL_GRACE", graceId],
    ]);
  });

});

import { rosterDetails } from "../src/modules/participation/application/roster-demographics";
it("limits the roster to verified gender and age on the lesson date", () => {
  const row = { student_profile_id: "a", gender: "FEMALE", birth_year: 2018, birth_month: 9, birth_day: 2 };
  expect(rosterDetails(row, "2026-09-01")).toEqual({ gender: "FEMALE", age: 7 });
  expect(rosterDetails(row, day)).toEqual({ gender: "FEMALE", age: 8 });
  expect(rosterDetails({ ...row, birth_day: null, gender: null }, day)).toEqual({ gender: null, age: null });
});
