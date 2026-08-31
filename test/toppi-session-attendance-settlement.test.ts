import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { D1CenterHouseClosureReader } from "../src/modules/delivery/application/center-house-closure-reader";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { IdentityToppiLearnerEligibilityReader } from "../src/modules/identity/application/toppi-learner-eligibility-reader";
import { ToppiEnrollmentService } from "../src/modules/toppi/application/toppi-enrollment-service";
import { ToppiSessionService } from "../src/modules/toppi/application/toppi-session-service";
import type { ToppiDeliverySlot, ToppiEnrollmentProjection, ToppiLevel } from "../src/modules/toppi/domain/toppi-enrollment";
import type { ToppiAttendanceSettlement, ToppiSession } from "../src/modules/toppi/domain/toppi-session";
import { D1ToppiEnrollmentRepository } from "../src/modules/toppi/infrastructure/d1/toppi-enrollment-repository";
import { D1ToppiSessionRepository } from "../src/modules/toppi/infrastructure/d1/toppi-session-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { commandReplayEvidence } from "../src/transport/command-replay-evidence";
import { executeTosLearningRequest } from "../src/transport/tos/tos-transport";

const db = env.DB;
const fixedNow = new Date("2026-08-28T12:00:00.000Z");
const effectiveAt = fixedNow.toISOString();
const localDate = "2026-08-28";
const centerRepository = new D1CenterRepository(db);
const centers = new CenterService(centerRepository);
const enrollmentRepository = new D1ToppiEnrollmentRepository(db, undefined, () => fixedNow);
const enrollmentService = new ToppiEnrollmentService(enrollmentRepository, new IdentityToppiLearnerEligibilityReader(db), centers, () => fixedNow);
const sessionRepository = new D1ToppiSessionRepository(db, undefined, () => fixedNow);
const sessionService = new ToppiSessionService(sessionRepository, enrollmentRepository, new IdentityToppiLearnerEligibilityReader(db), centers, new D1CenterHouseClosureReader(db), () => fixedNow);
const context = (): RequestContext => createRequestContext("development");

let centerId: CanonicalId<"center">;
let actorUserId: CanonicalId<"access_user">;
let founder: AccessPrincipal;
let access: AccessService;
let baselineSlot: ToppiDeliverySlot;
let baselineSession: ToppiSession;
let presentEnrollment: ToppiEnrollmentProjection;
let absentEnrollment: ToppiEnrollmentProjection;
let concurrentEnrollment: ToppiEnrollmentProjection;
let visitEnrollment: ToppiEnrollmentProjection;
let presentSettlement: ToppiAttendanceSettlement;

describe.sequential("Toppi Session Attendance Settlement", () => {
  beforeAll(async () => {
    centerId = (await ensureInitialCenter(centerRepository, fixedNow)).id;
    const bootstrap = await ensureFounderBootstrap(db, context(), "toppi-session-founder@pino.invalid");
    await ensurePermissionRegistry(db, context());
    actorUserId = bootstrap.founderUserId;
    access = new AccessService(db);
    founder = {
      userId: bootstrap.founderUserId,
      staffMemberId: null,
      externalProvider: "cloudflare_access",
      externalSubject: "toppi-session-founder",
      email: bootstrap.normalizedEmail,
    };
  });

  it("materializes only eligible slot weekdays, replays deterministically, and suppresses HOUSE-closed days", async () => {
    baselineSlot = await createSlot("Day-of Slot", 6, "day-of-slot");
    presentEnrollment = await activeEnrollment("Present Learner", 2, baselineSlot, "present");
    absentEnrollment = await activeEnrollment("Absent Learner", 3, baselineSlot, "absent");
    concurrentEnrollment = await activeEnrollment("Concurrent Learner", 4, baselineSlot, "concurrent");
    visitEnrollment = await activeEnrollment("Visit Learner", 5, baselineSlot, "visit");

    const input = await materializeInput(localDate, "materialize-baseline");
    const first = await sessionService.materializeDay(context(), input, localDate);
    const replayed = await sessionService.materializeDay(context(), input, localDate);
    baselineSession = first.find((session) => session.deliverySlotId === baselineSlot.id)!;
    expect(baselineSession).toMatchObject({ localDate, scheduledStartsAt: "2026-08-28T10:30:00.000Z", status: "SCHEDULED" });
    expect(replayed.map((session) => session.id)).toEqual(first.map((session) => session.id));
    const roster = await sessionService.roster(baselineSession.id);
    expect(roster.entries).toHaveLength(4);
    expect(roster.entries.every((entry) => entry.package.remainingUnits === 12 && entry.settlementAllowed)).toBe(true);

    const closedDate = "2026-12-25";
    await seedHouseClosure(closedDate, "2026-12-26");
    expect(await sessionService.materializeDay(context(), await materializeInput(closedDate, "materialize-closed"), closedDate)).toEqual([]);
    expect(await scalar("SELECT count(*) value FROM toppi_sessions WHERE center_id=? AND local_date=?", centerId, closedDate)).toBe(0);

    const cancelDate = "2027-01-01";
    const preClosure = await sessionService.materializeDay(context(), await materializeInput(cancelDate, "materialize-before-closure"), cancelDate);
    const cancellable = preClosure.find((session) => session.deliverySlotId === baselineSlot.id)!;
    await seedHouseClosure(cancelDate, "2027-01-02");
    expect(await sessionService.materializeDay(context(), await materializeInput(cancelDate, "materialize-after-closure"), cancelDate)).toEqual([]);
    expect(await db.prepare("SELECT status,cancellation_reason FROM toppi_sessions WHERE id=?").bind(cancellable.id).first()).toMatchObject({ status: "CANCELLED", cancellation_reason: "HOUSE_CLOSURE" });
    expect(await scalar("SELECT count(*) value FROM audit_events WHERE action='toppi.session.cancelled' AND subject_id=?", cancellable.id)).toBe(1);
  });

  it("does not treat PATH or RUNNING_CLASS exclusions as Toppi closure authority", async () => {
    const date = "2027-02-05";
    await seedNonHouseExclusions(date, "2027-02-06");
    const sessions = await sessionService.materializeDay(context(), await materializeInput(date, "non-house-exclusions"), date);
    expect(sessions.some((session) => session.deliverySlotId === baselineSlot.id)).toBe(true);
  });

  it("settles PRESENT and ABSENT as exactly one commercial unit and replays without duplication", async () => {
    const presentInput = await attendanceInput(presentEnrollment.id, baselineSession.id, "PRESENT", "present-once");
    presentSettlement = await sessionService.recordAttendance(context(), presentInput);
    const presentReplay = await sessionService.recordAttendance(context(), presentInput);
    expect(presentReplay.attendance.id).toBe(presentSettlement.attendance.id);
    expect(presentSettlement).toMatchObject({ learnerUnit: { ordinal: 1 }, remainingUnits: 11, packageStatus: "ACTIVE", enrollmentLifecycle: "ACTIVE" });
    expect(await unitCounts(presentEnrollment.id)).toEqual({ attendance: 1, learnerUnits: 1, consume: 1 });

    const absentInput = await attendanceInput(absentEnrollment.id, baselineSession.id, "ABSENT", "absent-once");
    const absent = await sessionService.recordAttendance(context(), absentInput);
    expect(absent).toMatchObject({ attendance: { outcome: "ABSENT" }, learnerUnit: { ordinal: 1 }, remainingUnits: 11 });
    expect(await unitCounts(absentEnrollment.id)).toEqual({ attendance: 1, learnerUnits: 1, consume: 1 });
  });

  it("serializes concurrent duplicate settlement and does not over-consume", async () => {
    const left = await attendanceInput(concurrentEnrollment.id, baselineSession.id, "PRESENT", "concurrent-left");
    const right = await attendanceInput(concurrentEnrollment.id, baselineSession.id, "PRESENT", "concurrent-right");
    const outcomes = await Promise.allSettled([
      sessionService.recordAttendance(context(), left),
      sessionService.recordAttendance(context(), right),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected");
    expect(rejected).toMatchObject({ status: "rejected", reason: { code: "TOPPI_ATTENDANCE_ALREADY_RECORDED" } });
    expect(await unitCounts(concurrentEnrollment.id)).toEqual({ attendance: 1, learnerUnits: 1, consume: 1 });
  });

  it("rolls back attendance, unit, audit, and command receipt together when the atomic batch fails", async () => {
    const enrollment = await activeEnrollment("Atomic Learner", 4, baselineSlot, "atomic-failure");
    const input = await attendanceInput(enrollment.id, baselineSession.id, "PRESENT", "atomic-failure-settle");
    const failureContext = context();
    const failingRepository = new D1ToppiSessionRepository(db, { commit: async (statements) => db.batch([...statements, db.prepare("INSERT INTO toppi_missing_atomic_table(value) VALUES(1)")]) }, () => fixedNow);
    const failingService = new ToppiSessionService(failingRepository, enrollmentRepository, new IdentityToppiLearnerEligibilityReader(db), centers, new D1CenterHouseClosureReader(db), () => fixedNow);
    await expect(failingService.recordAttendance(failureContext, input)).rejects.toMatchObject({ code: "PLATFORM_DATABASE_UNAVAILABLE" });
    expect(await unitCounts(enrollment.id)).toEqual({ attendance: 0, learnerUnits: 0, consume: 0 });
    expect(await scalar("SELECT count(*) value FROM audit_events WHERE request_id=?", failureContext.requestId)).toBe(0);
    expect(await scalar("SELECT count(*) value FROM command_receipts WHERE command_scope='toppi.attendance.record' AND idempotency_key_hash=?", input.idempotencyKeyHash)).toBe(0);
  });

  it("corrects PRESENT to ABSENT with versioned audit but never reverses or duplicates commercial movement", async () => {
    const before = await unitCounts(presentEnrollment.id);
    const corrected = await sessionService.correctAttendance(context(), {
      ...(await replay("POST", `toppi/attendance/${presentSettlement.attendance.id}/correct`, "correct-present", { outcome: "ABSENT" })),
      actorUserId,
      attendanceId: presentSettlement.attendance.id,
      expectedVersion: presentSettlement.attendance.version,
      outcome: "ABSENT",
      reason: "Canonical outcome correction",
    });
    expect(corrected).toMatchObject({ outcome: "ABSENT", version: 2, correctionReason: "Canonical outcome correction" });
    expect(await unitCounts(presentEnrollment.id)).toEqual(before);
    expect(await scalar("SELECT count(*) value FROM audit_events WHERE action='toppi.attendance.corrected' AND subject_id=?", presentSettlement.attendance.id)).toBe(1);
  });

  it("keeps Visit/check-in independent from Toppi Attendance and unit settlement", async () => {
    const operator = await staffUser("toppi-arrival", ["student.arrival.manage"], centerId);
    const studentId = visitEnrollment.student.id;
    const before = await unitCounts(visitEnrollment.id);
    const response = await executeTosLearningRequest(env, {
      method: "POST",
      path: `students/${studentId}/visits/open`,
      body: { centerId, checkedInAt: "2026-08-28T10:20:00.000Z", reason: "Arrival only" },
    }, operator.identity);
    expect(response.status).toBe(201);
    expect(await unitCounts(visitEnrollment.id)).toEqual(before);
  });

  it("denies Toppi TOS roster access outside the canonical Session Center", async () => {
    const otherCenterId = await createOtherCenter();
    const wrongCenter = await staffUser("toppi-wrong-center", ["toppi.attendance.view", "toppi.attendance.manage"], otherCenterId);
    const denied = await executeTosLearningRequest(env, {
      method: "GET",
      path: `toppi/sessions/${baselineSession.id}/roster`,
    }, wrongCenter.identity);
    expect(denied.status).toBe(403);

    const permitted = await staffUser("toppi-right-center", ["toppi.attendance.view"], centerId);
    const allowed = await executeTosLearningRequest(env, {
      method: "GET",
      path: `toppi/sessions/${baselineSession.id}/roster`,
    }, permitted.identity);
    expect(allowed.status).toBe(200);

    const noPermission = await staffUser("toppi-no-permission", ["student.arrival.manage"], centerId);
    const before = await unitCounts(visitEnrollment.id);
    const mutationDenied = await executeTosLearningRequest(env, {
      method: "POST",
      path: `toppi/sessions/${baselineSession.id}/attendance`,
      idempotencyKey: "toppi-no-permission-attendance",
      body: { enrollmentId: visitEnrollment.id, outcome: "PRESENT", recordedAt: "2026-08-28T11:00:00.000Z" },
    }, noPermission.identity);
    expect(mutationDenied.status).toBe(403);
    expect(await unitCounts(visitEnrollment.id)).toEqual(before);
  });

  it("rejects HOUSE-closure cancellation after Attendance has already settled", async () => {
    const date = "2027-01-08";
    const slot = await createSlot("Attended Closure Slot", 2, "attended-closure-slot");
    const enrollment = await activeEnrollment("Attended Closure Learner", 6, slot, "attended-closure");
    const sessions = await sessionService.materializeDay(context(), await materializeInput(date, "attended-closure-before"), date);
    const session = sessions.find((item) => item.deliverySlotId === slot.id)!;
    await sessionService.recordAttendance(context(), await attendanceInput(enrollment.id, session.id, "PRESENT", "attended-closure-settle", `${date}T11:00:00.000Z`));
    const before = await unitCounts(enrollment.id);
    await seedHouseClosure(date, "2027-01-09");
    const closureContext = context();
    await expect(sessionService.materializeDay(closureContext, await materializeInput(date, "attended-closure-after"), date))
      .rejects.toMatchObject({ code: "TOPPI_ATTENDANCE_INVALID_STATE" });
    expect(await unitCounts(enrollment.id)).toEqual(before);
    expect(await db.prepare("SELECT status FROM toppi_sessions WHERE id=?").bind(session.id).first()).toMatchObject({ status: "SCHEDULED" });
    expect(await scalar("SELECT count(*) value FROM audit_events WHERE request_id=? AND action='toppi.session.cancelled'", closureContext.requestId)).toBe(0);
  });
  it("keeps a prepared successor DRAFT when Unit 12 completes the predecessor", async () => {
    const slot = await createSlot("Prepared Successor Slot", 2, "prepared-successor-slot");
    const predecessor = await activeEnrollment("Prepared Successor Learner", 9, slot, "prepared-successor");
    const successor = await enrollmentService.prepareRenewal(context(), {
      ...(await replay("POST", `toppi/enrollments/${predecessor.id}/renewal`, "prepared-successor-renew", {})),
      actorUserId, predecessorEnrollmentId: predecessor.id, predecessorExpectedRevision: predecessor.revision,
    }, localDate);
    expect(successor).toMatchObject({ level: 10, lifecycle: "DRAFT" });
    const dates = Array.from({ length: 12 }, (_, index) => fridayFrom(localDate, index));
    for (let index = 0; index < dates.length; index += 1) {
      const date = dates[index]!;
      const sessions = await sessionService.materializeDay(context(), await materializeInput(date, `prepared-successor-day-${index + 1}`), date);
      const session = sessions.find((item) => item.deliverySlotId === slot.id)!;
      await sessionService.recordAttendance(context(), await attendanceInput(predecessor.id, session.id, "PRESENT", `prepared-successor-att-${index + 1}`, `${date}T11:00:00.000Z`));
    }
    expect(await db.prepare("SELECT lifecycle FROM toppi_enrollments WHERE id=?").bind(successor.id).first()).toMatchObject({ lifecycle: "DRAFT" });
    expect(await db.prepare("SELECT status FROM toppi_level_packages WHERE enrollment_id=?").bind(successor.id).first()).toMatchObject({ status: "DRAFT" });
  });

  it("completes Unit 12 atomically at Level 10 and exposes terminal program completion", async () => {
    const slot = await createSlot("Level Ten Slot", 2, "level-ten-slot");
    const enrollment = await activeEnrollment("Level Ten Learner", 10, slot, "level-ten");
    const dates = Array.from({ length: 12 }, (_, index) => fridayFrom(localDate, index));
    let final: ToppiAttendanceSettlement | null = null;

    for (let index = 0; index < dates.length; index += 1) {
      const date = dates[index]!;
      const sessions = await sessionService.materializeDay(context(), await materializeInput(date, `level-ten-day-${index + 1}`), date);
      const session = sessions.find((item) => item.deliverySlotId === slot.id)!;
      final = await sessionService.recordAttendance(context(), await attendanceInput(enrollment.id, session.id, index % 2 === 0 ? "PRESENT" : "ABSENT", `level-ten-att-${index + 1}`, `${date}T11:00:00.000Z`));
      expect(final.learnerUnit.ordinal).toBe(index + 1);
      expect(final.remainingUnits).toBe(11 - index);
    }

    expect(final).toMatchObject({ remainingUnits: 0, packageStatus: "COMPLETED", enrollmentLifecycle: "COMPLETED", programComplete: true });
    expect(await unitCounts(enrollment.id)).toEqual({ attendance: 12, learnerUnits: 12, consume: 12 });
    const revision = await scalar("SELECT revision value FROM toppi_enrollments WHERE id=?", enrollment.id);
    await expect(enrollmentService.prepareRenewal(context(), {
      ...(await replay("POST", `toppi/enrollments/${enrollment.id}/renewal`, "level-ten-no-eleven", {})),
      actorUserId,
      predecessorEnrollmentId: enrollment.id,
      predecessorExpectedRevision: revision,
    }, dates.at(-1)!)).rejects.toMatchObject({ code: "TOPPI_SUCCESSOR_INVALID" });
  });
});

async function eligibleStudent(displayName: string) {
  const student = await new StudentProfileService(db, () => fixedNow).create(context(), {
    displayName,
    birthYear: 2017,
    birthMonth: null,
    birthDay: null,
    birthPrecision: "YEAR_ONLY",
  });
  const parent = await new ParentUserService(db, () => fixedNow).create(context(), { displayName: `${displayName} Parent` });
  await new GuardianRelationshipService(db, () => fixedNow).create(context(), {
    studentId: student.id,
    parentUserId: parent.id,
    relationshipType: "PARENT",
    isPrimaryGuardian: true,
    effectiveFrom: "2026-01-01T00:00:00.000Z",
  });
  return student;
}

async function createSlot(displayName: string, capacity: number, key: string): Promise<ToppiDeliverySlot> {
  return enrollmentService.createSlot(context(), {
    ...(await replay("POST", "toppi/delivery-slots", key, { displayName, capacity })),
    actorUserId,
    centerId,
    displayName,
    weekdayIso: 5,
    startsLocal: "17:30",
    endsLocal: "18:30",
    capacity,
  }, localDate);
}

async function activeEnrollment(displayName: string, level: ToppiLevel, slot: ToppiDeliverySlot, key: string): Promise<ToppiEnrollmentProjection> {
  const student = await eligibleStudent(displayName);
  const enrollment = await enrollmentService.createEnrollment(context(), {
    ...(await replay("POST", "toppi/enrollments", `${key}-create`, { studentProfileId: student.id, level, slotId: slot.id })),
    actorUserId,
    studentProfileId: student.id,
    centerId,
    program: "CONFIDENT_COMMUNICATION",
    level,
    placement: { deliverySlotId: slot.id, effectiveFromLocalDate: localDate },
  }, localDate);
  return enrollmentService.activateEnrollment(context(), {
    ...(await replay("POST", `toppi/enrollments/${enrollment.id}/activate`, `${key}-activate`, {})),
    actorUserId,
    enrollmentId: enrollment.id,
    expectedRevision: enrollment.revision,
    serviceStartsOnLocalDate: localDate,
  }, localDate);
}

async function materializeInput(date: string, key: string) {
  return {
    ...(await replay("POST", "toppi/sessions/materialize-day", key, { centerId, localDate: date })),
    actorUserId,
    centerId,
  };
}

async function attendanceInput(
  enrollmentId: CanonicalId<"toppi_enrollment">,
  sessionId: CanonicalId<"toppi_session">,
  outcome: "PRESENT" | "ABSENT",
  key: string,
  recordedAt = "2026-08-28T11:00:00.000Z",
) {
  return {
    ...(await replay("POST", `toppi/sessions/${sessionId}/attendance`, key, { enrollmentId, outcome, recordedAt })),
    actorUserId,
    sessionId,
    enrollmentId,
    outcome,
    recordedAt,
  };
}

function replay(method: string, path: string, idempotencyKey: string, body: Record<string, unknown>) {
  return commandReplayEvidence({ method, path, idempotencyKey, body });
}

async function unitCounts(enrollmentId: CanonicalId<"toppi_enrollment">) {
  const row = await db.prepare(`
    SELECT
      (SELECT count(*) FROM toppi_attendance_records WHERE enrollment_id=?) attendance,
      (SELECT count(*) FROM toppi_learner_units WHERE enrollment_id=?) learner_units,
      (SELECT count(*) FROM toppi_service_unit_movements m JOIN toppi_level_packages p ON p.id=m.level_package_id WHERE p.enrollment_id=? AND m.movement_type='CONSUME') consume
  `).bind(enrollmentId, enrollmentId, enrollmentId).first<{ attendance: number; learner_units: number; consume: number }>();
  return { attendance: Number(row?.attendance ?? 0), learnerUnits: Number(row?.learner_units ?? 0), consume: Number(row?.consume ?? 0) };
}

async function scalar(sql: string, ...args: unknown[]): Promise<number> {
  const row = await db.prepare(sql).bind(...args).first<{ value: number }>();
  return Number(row?.value ?? 0);
}

async function seedNonHouseExclusions(startsOn: string, endsBefore: string) {
  const pathId = createCanonicalId<"path_program">();
  const spaceId = createCanonicalId<"learning_space">();
  const classId = createCanonicalId<"running_class">();
  const pathExclusionId = createCanonicalId<"calendar_exclusion">();
  const classExclusionId = createCanonicalId<"calendar_exclusion">();
  await db.batch([
    db.prepare("INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)").bind(pathId, `toppi-non-house-${pathId.slice(-6)}`, "Toppi Non-House Path", effectiveAt, effectiveAt),
    db.prepare("INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,4,'ACTIVE',1,?,?)").bind(spaceId, centerId, `toppi-space-${spaceId.slice(-6)}`, "Toppi Non-House Space", effectiveAt, effectiveAt),
    db.prepare("INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,5,'09:00','10:00','FIXED_COHORT',60,4,'ACTIVE',1,?,?)").bind(classId, centerId, pathId, spaceId, "Toppi Non-House Class", effectiveAt, effectiveAt),
    db.prepare("INSERT INTO calendar_exclusions(id,center_id,scope_type,path_program_id,running_class_id,starts_on_local_date,ends_before_local_date,reason,reason_detail,status,version,created_by_user_id,created_at) VALUES(?,?,'PATH',?,NULL,?,?,'MAINTENANCE','Toppi PATH exclusion fixture','ACTIVE',1,?,?)").bind(pathExclusionId, centerId, pathId, startsOn, endsBefore, actorUserId, effectiveAt),
    db.prepare("INSERT INTO calendar_exclusions(id,center_id,scope_type,path_program_id,running_class_id,starts_on_local_date,ends_before_local_date,reason,reason_detail,status,version,created_by_user_id,created_at) VALUES(?,?,'RUNNING_CLASS',NULL,?,?,?,'MAINTENANCE','Toppi class exclusion fixture','ACTIVE',1,?,?)").bind(classExclusionId, centerId, classId, startsOn, endsBefore, actorUserId, effectiveAt),
  ]);
}

async function seedHouseClosure(startsOn: string, endsBefore: string) {
  const id = createCanonicalId<"calendar_exclusion">();
  await db.prepare(`
    INSERT INTO calendar_exclusions(id,center_id,scope_type,path_program_id,running_class_id,starts_on_local_date,ends_before_local_date,reason,reason_detail,status,version,created_by_user_id,created_at)
    VALUES(?,?,'HOUSE',NULL,NULL,?,?,'HOUSE_CLOSURE','Toppi closure fixture','ACTIVE',1,?,?)
  `).bind(id, centerId, startsOn, endsBefore, actorUserId, effectiveAt).run();
  return id;
}

async function staffUser(prefix: string, permissionKeys: string[], scopeId: CanonicalId<"center">) {
  const staffId = createCanonicalId<"staff_member">();
  const userId = createCanonicalId<"access_user">();
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `${prefix}-${userId}`;
  const email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  await db.batch([
    db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)").bind(staffId, prefix, email, effectiveAt, effectiveAt),
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(userId, staffId, effectiveAt, effectiveAt),
    db.prepare("INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)")
      .bind(identityId, userId, subject, email, effectiveAt, effectiveAt),
  ]);
  const roleId = await access.createRole(context(), founder, { roleKey: `${prefix}-${userId.slice(-8)}`, displayName: prefix, permissionKeys });
  await access.assignRole(context(), founder, { userId, roleId, scopeType: "CENTER", scopeId });
  return { userId, identity: identity(subject, email) };
}

function identity(subject: string, email: string): VerifiedAccessIdentity {
  return { provider: "cloudflare_access", subject, email, issuer: "https://pino.cloudflareaccess.com", audience: ["tos"], expiresAt: 4_102_444_800 };
}

async function createOtherCenter(): Promise<CanonicalId<"center">> {
  const id = createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Toppi Other','Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id, `toppi-other-${id.slice(-6)}`, effectiveAt, effectiveAt).run();
  return id;
}

function fridayFrom(start: string, weekOffset: number): string {
  const date = new Date(`${start}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + weekOffset * 7);
  return date.toISOString().slice(0, 10);
}
