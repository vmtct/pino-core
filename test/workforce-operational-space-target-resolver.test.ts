import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { DeliveryOperationalResponsibilitySessionProvider } from "../src/modules/delivery/application/operational-session-context-provider";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { WorkforceOperationalSpaceTargetResolver } from "../src/modules/workforce/application/operational-space-target-resolver";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-10-11T00:00:00.000Z";
const workDate = "2026-10-13";

interface Fixture {
  userId: CanonicalId<"access_user">;
  centerId: CanonicalId<"center">;
  otherCenterId: CanonicalId<"center">;
  pathId: CanonicalId<"path_program">;
  spaceA: CanonicalId<"learning_space">;
  spaceB: CanonicalId<"learning_space">;
  otherCenterSpace: CanonicalId<"learning_space">;
  runningClassId: CanonicalId<"running_class">;
  rootSessionId: CanonicalId<"session">;
  responsibilityId: CanonicalId<"running_class_responsibility">;
}

describe("PAP-463 operational Session/Space resolver", () => {
  it("uses the immutable Session Space snapshot even after RunningClass Space changes", async () => {
    const fixture = await setupFixture();
    const resolver = createResolver();

    const first = await resolver.resolve(fixture.responsibilityId);
    expect(first.targets).toEqual([
      expect.objectContaining({
        runningClassId: fixture.runningClassId,
        sessionId: fixture.rootSessionId,
        rootSessionId: fixture.rootSessionId,
        learningSpaceId: fixture.spaceA,
        centerId: fixture.centerId,
        workDate,
        replacementDepth: 0,
      }),
    ]);

    await db.prepare(`UPDATE running_classes SET learning_space_id=?,version=version+1,updated_at=? WHERE id=?`)
      .bind(fixture.spaceB, "2026-10-11T01:00:00.000Z", fixture.runningClassId).run();

    const afterClassChange = await resolver.resolve(fixture.responsibilityId);
    expect(afterClassChange.targets[0]).toMatchObject({
      sessionId: fixture.rootSessionId,
      learningSpaceId: fixture.spaceA,
    });
  });

  it("uses an explicit replacement Session's own Space only after the original is cancelled", async () => {
    const fixture = await setupFixture();
    const context = createRequestContext("development");
    const sessions = new SessionService(db, undefined, () => new Date("2026-10-11T02:00:00.000Z"));
    await sessions.cancel(context, fixture.rootSessionId, {
      expectedVersion: 1,
      cancelledByUserId: fixture.userId,
      reason: "Recovery Session required",
    });
    const replacement = await sessions.createStandalone(context, {
      centerId: fixture.centerId,
      pathProgramId: fixture.pathId,
      learningSpaceId: fixture.spaceB,
      localDate: workDate,
      windowStartsLocal: "18:30",
      windowEndsLocal: "20:00",
      replacementForSessionId: fixture.rootSessionId,
      createdByUserId: fixture.userId,
    });

    const result = await createResolver().resolve(fixture.responsibilityId);
    expect(result.targets).toEqual([
      expect.objectContaining({
        rootSessionId: fixture.rootSessionId,
        sessionId: replacement.id,
        replacementForSessionId: fixture.rootSessionId,
        replacementDepth: 1,
        learningSpaceId: fixture.spaceB,
      }),
    ]);
    expect(result.exclusions).toContainEqual({
      sessionId: fixture.rootSessionId,
      rootSessionId: fixture.rootSessionId,
      reason: "CANCELLED",
    });
  });

  it("does not activate a replacement while the original Session remains operational", async () => {
    const fixture = await setupFixture();
    const context = createRequestContext("development");
    const sessions = new SessionService(db, undefined, () => new Date("2026-10-11T02:10:00.000Z"));
    const replacement = await sessions.createStandalone(context, {
      centerId: fixture.centerId,
      pathProgramId: fixture.pathId,
      learningSpaceId: fixture.spaceB,
      localDate: workDate,
      windowStartsLocal: "18:30",
      windowEndsLocal: "20:00",
      replacementForSessionId: fixture.rootSessionId,
      createdByUserId: fixture.userId,
    });

    const result = await createResolver().resolve(fixture.responsibilityId);
    expect(result.targets.map((target) => target.sessionId)).toEqual([fixture.rootSessionId]);
    expect(result.exclusions).toContainEqual({
      sessionId: replacement.id,
      rootSessionId: fixture.rootSessionId,
      reason: "REPLACEMENT_NOT_ACTIVE",
    });
  });

  it.each([
    ["WRONG_CENTER", { center: "other", date: workDate, start: "18:30", end: "20:00", space: "other" }],
    ["WRONG_DATE", { center: "same", date: "2026-10-14", start: "18:30", end: "20:00", space: "b" }],
    ["OUTSIDE_SHIFT", { center: "same", date: workDate, start: "16:30", end: "18:00", space: "b" }],
    ["MISSING_SPACE", { center: "same", date: workDate, start: "18:30", end: "20:00", space: "none" }],
  ] as const)("fails closed with %s instead of inferring a Space", async (expectedReason, replacementInput) => {
    const fixture = await setupFixture();
    const context = createRequestContext("development");
    const sessions = new SessionService(db, undefined, () => new Date("2026-10-11T03:00:00.000Z"));
    await sessions.cancel(context, fixture.rootSessionId, {
      expectedVersion: 1,
      cancelledByUserId: fixture.userId,
      reason: "Exercise replacement exclusion",
    });
    const replacement = await sessions.createStandalone(context, {
      centerId: replacementInput.center === "same" ? fixture.centerId : fixture.otherCenterId,
      pathProgramId: fixture.pathId,
      learningSpaceId: replacementInput.space === "none"
        ? null
        : replacementInput.space === "other"
          ? fixture.otherCenterSpace
          : fixture.spaceB,
      localDate: replacementInput.date,
      windowStartsLocal: replacementInput.start,
      windowEndsLocal: replacementInput.end,
      replacementForSessionId: fixture.rootSessionId,
      createdByUserId: fixture.userId,
    });

    const result = await createResolver().resolve(fixture.responsibilityId);
    expect(result.targets).toEqual([]);
    expect(result.exclusions).toContainEqual({
      sessionId: replacement.id,
      rootSessionId: fixture.rootSessionId,
      reason: expectedReason,
    });
  });

  it("fails closed when cancellation has multiple live replacement leaves", async () => {
    const fixture = await setupFixture();
    const context = createRequestContext("development");
    const sessions = new SessionService(db, undefined, () => new Date("2026-10-11T04:00:00.000Z"));
    await sessions.cancel(context, fixture.rootSessionId, {
      expectedVersion: 1,
      cancelledByUserId: fixture.userId,
      reason: "Exercise ambiguous replacement",
    });
    const replacementA = await sessions.createStandalone(context, {
      centerId: fixture.centerId,
      pathProgramId: fixture.pathId,
      learningSpaceId: fixture.spaceA,
      localDate: workDate,
      windowStartsLocal: "18:00",
      windowEndsLocal: "19:00",
      replacementForSessionId: fixture.rootSessionId,
      createdByUserId: fixture.userId,
    });
    const replacementB = await new SessionService(db, undefined, () => new Date("2026-10-11T04:00:00.010Z")).createStandalone(context, {
      centerId: fixture.centerId,
      pathProgramId: fixture.pathId,
      learningSpaceId: fixture.spaceB,
      localDate: workDate,
      windowStartsLocal: "19:00",
      windowEndsLocal: "20:00",
      replacementForSessionId: fixture.rootSessionId,
      createdByUserId: fixture.userId,
    });

    const result = await createResolver().resolve(fixture.responsibilityId);
    expect(result.targets).toEqual([]);
    expect(result.exclusions).toEqual(expect.arrayContaining([
      { sessionId: replacementA.id, rootSessionId: fixture.rootSessionId, reason: "AMBIGUOUS_REPLACEMENT" },
      { sessionId: replacementB.id, rootSessionId: fixture.rootSessionId, reason: "AMBIGUOUS_REPLACEMENT" },
    ]));
  });
});

function createResolver(): WorkforceOperationalSpaceTargetResolver {
  return new WorkforceOperationalSpaceTargetResolver(
    db,
    new DeliveryOperationalResponsibilitySessionProvider(db),
  );
}

async function setupFixture(): Promise<Fixture> {
  const context = createRequestContext("development");
  const bootstrap = await ensureFounderBootstrap(db, context, `pap463-${createCanonicalId().slice(-8)}@pino.invalid`);
  const centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
  const otherCenterId = createCanonicalId<"center">();
  const pathId = createCanonicalId<"path_program">();
  const spaceA = createCanonicalId<"learning_space">();
  const spaceB = createCanonicalId<"learning_space">();
  const otherCenterSpace = createCanonicalId<"learning_space">();
  const runningClassId = createCanonicalId<"running_class">();
  const rootSessionId = createCanonicalId<"session">();
  const staffId = createCanonicalId<"staff_member">();
  const templateId = createCanonicalId<"shift_template">();
  const assignmentId = createCanonicalId<"shift_assignment">();
  const responsibilityId = createCanonicalId<"running_class_responsibility">();
  const code = createCanonicalId().slice(-8);

  await db.batch([
    db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`)
      .bind(otherCenterId, `pap463-${code}`, `PAP463 ${code}`, at, at),
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`)
      .bind(pathId, `pap463-${code}`, `PAP463 ${code}`, at, at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'PAP463 A',6,8,'ACTIVE',1,?,?)`)
      .bind(spaceA, centerId, `a-${code}`, at, at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'PAP463 B',6,8,'ACTIVE',1,?,?)`)
      .bind(spaceB, centerId, `b-${code}`, at, at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'PAP463 Other',6,8,'ACTIVE',1,?,?)`)
      .bind(otherCenterSpace, otherCenterId, `o-${code}`, at, at),
    db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,2,'18:00','19:30','FIXED_COHORT',90,6,8,'ACTIVE',1,?,?)`)
      .bind(runningClassId, centerId, pathId, spaceA, `PAP463 ${code}`, at, at),
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
      .bind(staffId, `PAP463 ${code}`, at, at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'PAP463 Shift','17:30','21:00','ACTIVE',?,?)`)
      .bind(templateId, centerId, `shift-${code}`, at, at),
  ]);

  await db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'2026-10-13T11:00:00.000Z','2026-10-13T12:30:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'PAP463_TEST_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`)
    .bind(rootSessionId, centerId, pathId, spaceA, runningClassId, workDate, `${workDate}T18:00`, `${workDate}T19:30`, bootstrap.founderUserId, at, at).run();
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`)
    .bind(assignmentId, staffId, centerId, workDate, templateId, bootstrap.founderUserId, at, at, at).run();
  await db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHER',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`)
    .bind(responsibilityId, assignmentId, runningClassId, bootstrap.founderUserId, at, at, at).run();

  return {
    userId: bootstrap.founderUserId,
    centerId,
    otherCenterId,
    pathId,
    spaceA,
    spaceB,
    otherCenterSpace,
    runningClassId,
    rootSessionId,
    responsibilityId,
  };
}
