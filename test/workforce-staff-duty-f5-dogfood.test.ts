import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { SyllabusService } from "../src/modules/catalog/application/syllabus-service";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { LearningSpaceService } from "../src/modules/delivery/application/learning-space-service";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { BookingService } from "../src/modules/participation/application/booking-service";
import { ClassroomDiaryService } from "../src/modules/participation/application/classroom-diary-service";
import { ParticipationSettlementService } from "../src/modules/participation/application/participation-settlement-service";
import { SessionLearningOwnerService } from "../src/modules/participation/application/session-learning-owner-service";
import { StaffDutyLearningProjectionService } from "../src/modules/participation/application/staff-duty-learning-projection-service";
import { DeliveryStaffDutyBoardContextProvider } from "../src/modules/delivery/application/staff-duty-board-context-provider";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { CenterTimeContextAdapter } from "../src/modules/workforce/application/center-time-context-adapter";
import { StaffMemberService } from "../src/modules/workforce/application/staff-member-service";
import { WorkforceStaffDutyGateService } from "../src/modules/workforce/application/staff-duty-gate-service";
import { WorkforceStaffDutyService } from "../src/modules/workforce/application/staff-duty-orchestration-service";
import { LearningStaffDutyObligationSource, StaffDutyAcknowledgementObligationSource, WorkforceShiftBriefingSource } from "../src/modules/workforce/application/staff-duty-source-adapters";
import { WorkforceShiftOperationsService, type WorkforceShiftAuthorizer } from "../src/modules/workforce/application/shift-operations-service";
import { WorkforceTimekeepingService } from "../src/modules/workforce/application/timekeeping-service";
import { D1StaffDutyRepository } from "../src/modules/workforce/infrastructure/d1/staff-duty-repository";
import type { StaffDutyBoard } from "../src/modules/workforce/domain/staff-duty-runtime";
import type { TermWeekContextProvider } from "../src/modules/workforce/domain/shift-operations";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { assignStaffCenter } from "./helpers/workforce-center-fixture";

const db = env.DB;
const workDate = "2026-09-05";
let sequence = 20_000;

const authorizer: WorkforceShiftAuthorizer = {
  authorizeSurface: () => Promise.resolve(),
  authorize: () => Promise.resolve(),
};
const termWeeks: TermWeekContextProvider = { getTermWeekContext: () => Promise.resolve(null) };
const availabilityPolicy = { decide: () => Promise.resolve({ allowed: true as const }) };
const timekeepingPolicy = { decide: () => Promise.resolve({ allowed: true as const }) };

function replay() {
  return {
    idempotencyKeyHash: (sequence++).toString(16).padStart(64, "0"),
    requestFingerprint: (sequence++).toString(16).padStart(64, "0"),
  };
}
function ctx() { return createRequestContext("development"); }
function source(board: StaffDutyBoard, sessionId: string, suffix: "attendance" | "diary") {
  return board.duties.find((item) => item.sourceRef === `session:${sessionId}:${suffix}`);
}
type DogfoodFixture = Awaited<ReturnType<typeof fixture>>;

async function fixture(seed: string, sessionCount: 1 | 2) {
  let now = new Date("2026-09-05T09:00:00.000Z"); // 16:00 Asia/Ho_Chi_Minh
  const clock = () => now;
  const centerRepo = new D1CenterRepository(db);
  const center = await ensureInitialCenter(centerRepo, new Date("2026-09-01T00:00:00.000Z"));
  const staffId = createCanonicalId<"staff_member">();
  const staffUserId = createCanonicalId<"access_user">();
  const managerUserId = createCanonicalId<"access_user">();
  const at = now.toISOString();
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`)
      .bind(staffId, `${seed} Staff`, `${seed}-staff@pino.invalid`, at, at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`)
      .bind(staffUserId, staffId, at, at),
    db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`)
      .bind(managerUserId, at, at),
  ]);
  await assignStaffCenter(db, staffId, center.id);
  const staffPrincipal: AccessPrincipal = { userId: staffUserId, staffMemberId: staffId, externalProvider: "local_password", externalSubject: `f5:${staffUserId}`, email: `${seed}-staff@pino.invalid` };
  const managerPrincipal: AccessPrincipal = { userId: managerUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `f5:${managerUserId}`, email: `${seed}-manager@pino.invalid` };
  const paths = new PathProgramService(db, clock);
  const syllabi = new SyllabusService(db, clock);
  const spaces = new LearningSpaceService(db, clock);
  const sessionsService = new SessionService(db, undefined, clock);
  const owners = new SessionLearningOwnerService(db, clock);
  const students = new StudentProfileService(db, clock);
  const bookings = new BookingService(db, clock);
  const settlements = new ParticipationSettlementService(db, clock);
  const diaries = new ClassroomDiaryService(db, clock);

  const path = await paths.create(ctx(), { code: `${seed}-${createCanonicalId().slice(-8)}`.toLowerCase(), displayName: `${seed} Path` });
  const syllabus = await syllabi.create(ctx(), { pathProgramId: path.id, title: `${seed} Syllabus`, publicationStatus: "PUBLISHED" });
  const space = await spaces.create(ctx(), { centerId: center.id, code: `${seed}-${createCanonicalId().slice(-8)}`.toLowerCase(), displayName: `${seed} Studio`, optimalConcurrentCapacity: 8, hardConcurrentCapacity: 12 });
  const windows: Array<readonly [string, string]> = sessionCount === 1 ? [["14:00", "15:00"]] : [["13:00", "14:00"], ["14:00", "15:00"]];
  const sessions = [] as Awaited<ReturnType<SessionService["createStandalone"]>>[];
  const bookingRows = [] as Awaited<ReturnType<BookingService["create"]>>[];
  const studentRows = [] as Awaited<ReturnType<StudentProfileService["create"]>>[];
  for (const [index, [windowStartsLocal, windowEndsLocal]] of windows.entries()) {
    const session = await sessionsService.createStandalone(ctx(), { centerId: center.id, pathProgramId: path.id, learningSpaceId: space.id, localDate: workDate, windowStartsLocal, windowEndsLocal, primarySyllabusId: syllabus.id, createdByUserId: managerUserId });
    await owners.assign(ctx(), session.id, { ...replay(), staffMemberId: staffId, actorUserId: managerUserId });
    const student = await students.create(ctx(), { displayName: `${seed} Learner ${index + 1}`, birthYear: 2018, birthMonth: 6, birthDay: null, birthPrecision: "YEAR_MONTH" });
    const booking = await bookings.create(ctx(), { ...replay(), studentProfileId: student.id, sessionId: session.id, bookingBasis: "EXPLORE" });
    await bookings.confirm(ctx(), booking.id, { ...replay(), expectedVersion: booking.version, actorUserId: managerUserId });
    sessions.push(session); bookingRows.push(booking); studentRows.push(student);
  }
  const staff = new StaffMemberService(db);
  const shifts = new WorkforceShiftOperationsService(db, authorizer, termWeeks, availabilityPolicy, staff, clock);
  const template = await shifts.createShiftTemplate(managerPrincipal, { centerId: center.id, code: `${seed}-SHIFT-${createCanonicalId().slice(-6)}`, displayLabel: `${seed} Teaching`, startLocalTime: "12:00", endLocalTime: "18:00" });
  const assignment = await shifts.createAssignment(ctx(), managerPrincipal, { ...replay(), staffMemberId: staffId, centerId: center.id, workDate, shiftTemplateId: template.id, termWeekId: null });

  const repository = new D1StaffDutyRepository(db);
  const briefings = new WorkforceShiftBriefingSource(db);
  const learning = new LearningStaffDutyObligationSource(new StaffDutyLearningProjectionService(db));
  const acknowledgements = new StaffDutyAcknowledgementObligationSource(briefings, repository);
  const gate = new WorkforceStaffDutyGateService([acknowledgements, learning], ["WORKFORCE", "LEARNING"]);
  const duty = new WorkforceStaffDutyService(db, authorizer, briefings, gate, { authorize: () => Promise.resolve() }, clock, undefined, new DeliveryStaffDutyBoardContextProvider(db));
  const centers = new CenterService(centerRepo);
  const timekeeping = new WorkforceTimekeepingService(db, authorizer, staff, new CenterTimeContextAdapter(centers), timekeepingPolicy, clock);

  return {
    center, staffId, staffUserId, managerUserId, staffPrincipal, managerPrincipal,
    path, syllabus, space, sessions, bookings: bookingRows, students: studentRows,
    shifts, template, assignment, settlements, diaries, duty, repository, timekeeping,
    now: () => now,
    advance(value: string) { now = new Date(value); },
  };
}

async function acknowledgeAndCheckIn(f: DogfoodFixture) {
  const before = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate, action: "CHECK_IN" });
  expect(before.gate.mode).toBe("ADVISORY");
  expect(before.briefing).not.toBeNull();
  expect(before.duties).toEqual(expect.arrayContaining([expect.objectContaining({ type: "SHIFT_BRIEFING_ACKNOWLEDGEMENT", status: "PENDING" })]));
  const briefing = before.briefing!;
  await expect(f.duty.acknowledgeSelf(ctx(), f.staffPrincipal, { centerId: f.center.id, workDate, briefingRef: briefing.briefingRef, briefingRevision: `${briefing.revision}-stale` }))
    .rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CONFLICT" });
  await f.duty.acknowledgeSelf(ctx(), f.staffPrincipal, { centerId: f.center.id, workDate, briefingRef: briefing.briefingRef, briefingRevision: briefing.revision });
  const acknowledged = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate, action: "CHECK_IN" });
  expect(acknowledged.duties).toEqual(expect.arrayContaining([expect.objectContaining({ type: "SHIFT_BRIEFING_ACKNOWLEDGEMENT", status: "SATISFIED" })]));
  return f.timekeeping.checkInSelf(ctx(), f.staffPrincipal, f.center.id, f.assignment.id);
}
async function settleAbsent(f: DogfoodFixture, index: number) {
  return f.settlements.settle(ctx(), {
    ...replay(),
    studentProfileId: f.students[index]!.id,
    sessionId: f.sessions[index]!.id,
    basis: "EXPLORE",
    attendanceStatus: "ABSENT",
    recordedAt: f.now().toISOString(),
    recordedByUserId: f.staffUserId,
    bookingId: f.bookings[index]!.id,
  });
}

/** Compatibility-only source fixture: current canonical PRESENT writes create Diary atomically.
 * This deliberately reproduces a legacy Learning source state; it never writes Duty, exception, or Timekeeping truth. */
async function seedLegacyPresentWithoutDiary(f: DogfoodFixture, index: number) {
  const participationId = createCanonicalId<"session_participation">();
  const attendanceId = createCanonicalId<"attendance">();
  const at = f.now().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO session_participations(id,student_profile_id,session_id,participation_basis,commercial_consequence,booking_id,settled_at,created_at) VALUES(?,?,?,'EXPLORE','NO_SERVICE_UNIT',?,?,?)`)
      .bind(participationId, f.students[index]!.id, f.sessions[index]!.id, f.bookings[index]!.id, at, at),
    db.prepare(`INSERT INTO attendance_records(id,session_participation_id,status,recorded_at,recorded_by_user_id,created_at,updated_at,version) VALUES(?,?,'PRESENT',?,?,?,?,1)`)
      .bind(attendanceId, participationId, at, f.staffUserId, at, at),
  ]);
  return participationId;
}

async function completeLegacyDiary(f: DogfoodFixture, participationId: CanonicalId<"session_participation">) {
  const plan = f.diaries.planCreate(ctx(), participationId, {
    syllabusId: f.syllabus.id,
    learningOwnerStaffId: f.staffId,
    learningNote: "F5 legacy compatibility closeout",
  }, f.now().toISOString());
  await new D1AtomicWriter(db).commit(plan.statements);
  return f.diaries.get(plan.id);
}

function unresolved(board: StaffDutyBoard) {
  return board.duties.filter((item) => item.status === "PENDING" || item.status === "BLOCKED");
}
describe.sequential("WFM-DUTY F5 advisory dogfood", () => {
  it("converges a one-Session Attendance duty from canonical Learning settlement", async () => {
    const f = await fixture(`f5-one-${createCanonicalId().slice(-6)}`, 1);
    await acknowledgeAndCheckIn(f);
    await expect(f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate: "2026-09-04", action: "CHECK_OUT" }))
      .rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CONFLICT" });
    await expect(f.duty.getSelfBoard(f.staffPrincipal, { centerId: createCanonicalId<"center">(), workDate, action: "CHECK_OUT" }))
      .rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CONFLICT" });
    const before = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate, action: "CHECK_OUT" });
    expect(before.gate.mode).toBe("ADVISORY");
    expect(source(before, f.sessions[0]!.id, "attendance")?.status).toBe("PENDING");
    expect(source(before, f.sessions[0]!.id, "diary")?.status).toBe("PENDING");
    expect(unresolved(before).map((item) => item.sourceRef).sort()).toEqual([`session:${f.sessions[0]!.id}:attendance`, `session:${f.sessions[0]!.id}:diary`].sort());

    const settled = await settleAbsent(f, 0);
    const after = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate, action: "CHECK_OUT" });
    expect(source(after, f.sessions[0]!.id, "attendance")?.status).toBe("SATISFIED");
    expect(source(after, f.sessions[0]!.id, "diary")?.status).toBe("SATISFIED");
    expect(unresolved(after)).toEqual([]);

    f.advance("2026-09-05T09:01:00.000Z");
    const closed = await f.timekeeping.checkOutSelf(ctx(), f.staffPrincipal);
    expect(closed.status).toBe("CLOSED");
    const actions = (await db.prepare(`SELECT action FROM audit_events WHERE actor_id=? ORDER BY occurred_at,id`).bind(f.staffUserId).all<{ action: string }>()).results.map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["WORKFORCE_STAFF_DUTY_BRIEFING_ACKNOWLEDGED", "WORKFORCE_TIMEKEEPING_CHECKED_IN", "WORKFORCE_TIMEKEEPING_CHECKED_OUT"]));
    expect(await db.prepare(`SELECT action FROM audit_events WHERE subject_id=? AND action='attendance.recorded'`).bind(settled.attendance.id).first()).not.toBeNull();
  });
  it("binds exact multi-Session unresolved sets, rejects stale approval, and never reuses an old exception", async () => {
    const f = await fixture(`f5-multi-${createCanonicalId().slice(-6)}`, 2);
    const open = await acknowledgeAndCheckIn(f);
    const legacyParticipation = await seedLegacyPresentWithoutDiary(f, 0);

    const initial = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate, action: "CHECK_OUT" });
    expect(initial.gate.timekeepingSessionId).toBe(open.id);
    expect(source(initial, f.sessions[0]!.id, "attendance")?.status).toBe("SATISFIED");
    expect(source(initial, f.sessions[0]!.id, "diary")?.status).toBe("PENDING");
    expect(source(initial, f.sessions[1]!.id, "attendance")?.status).toBe("PENDING");
    expect(source(initial, f.sessions[1]!.id, "diary")?.status).toBe("PENDING");
    expect(new Set(initial.duties.map((item) => item.sourceRef)).size).toBe(initial.duties.length);

    const first = await f.duty.requestCheckoutException(ctx(), f.staffPrincipal, { reason: "Need governed checkout while two source duties remain" });
    expect(first.timekeepingSessionId).toBe(open.id);
    expect(first.obligationRefs).toEqual([
      `LEARNING::CLASSROOM_DIARY_COMPLETION::session:${f.sessions[0]!.id}:diary`,
      `LEARNING::LEARNING_SESSION_ATTENDANCE_SETTLEMENT::session:${f.sessions[1]!.id}:attendance`,
      `LEARNING::CLASSROOM_DIARY_COMPLETION::session:${f.sessions[1]!.id}:diary`,
    ].sort());
    expect(first.status).toBe("REQUESTED");

    await settleAbsent(f, 1);
    const narrowed = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate, action: "CHECK_OUT" });
    expect(unresolved(narrowed).map((item) => item.sourceRef)).toEqual([`session:${f.sessions[0]!.id}:diary`]);
    await expect(f.duty.approveCheckoutException(ctx(), {
      exceptionId: first.id,
      expectedVersion: first.version,
      proof: { managerUserId: f.managerUserId, verifiedAt: f.now().toISOString(), proofRef: "f5-stale-proof" },
    })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CONFLICT" });
    expect((await f.repository.findById(first.id))?.status).toBe("REQUESTED");

    const second = await f.duty.requestCheckoutException(ctx(), f.staffPrincipal, { reason: "Only legacy Diary remains before handoff" });
    expect(second.obligationRefs).toEqual([`LEARNING::CLASSROOM_DIARY_COMPLETION::session:${f.sessions[0]!.id}:diary`]);
    expect(second.obligationSetHash).not.toBe(first.obligationSetHash);
    const approved = await f.duty.approveCheckoutException(ctx(), {
      exceptionId: second.id,
      expectedVersion: second.version,
      proof: { managerUserId: f.managerUserId, verifiedAt: f.now().toISOString(), proofRef: "f5-fresh-manager-proof" },
    });
    expect(approved).toMatchObject({ status: "APPROVED", approvedByUserId: f.managerUserId, approvalProofRef: "f5-fresh-manager-proof" });

    const stillPending = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate, action: "CHECK_OUT" });
    expect(source(stillPending, f.sessions[0]!.id, "diary")?.status).toBe("PENDING");
    expect(stillPending.checkoutException?.status).toBe("APPROVED");

    await completeLegacyDiary(f, legacyParticipation);
    const clean = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate, action: "CHECK_OUT" });
    expect(unresolved(clean)).toEqual([]);
    expect(clean.checkoutException?.id).toBe(second.id);
    expect(clean.checkoutException?.status).toBe("APPROVED");
    f.advance("2026-09-05T09:02:00.000Z");
    expect((await f.timekeeping.checkOutSelf(ctx(), f.staffPrincipal)).status).toBe("CLOSED");

    const nextDate = "2026-09-06";
    f.advance("2026-09-06T09:00:00.000Z");
    const nextAssignment = await f.shifts.createAssignment(ctx(), f.managerPrincipal, {
      ...replay(), staffMemberId: f.staffId, centerId: f.center.id, workDate: nextDate, shiftTemplateId: f.template.id, termWeekId: null,
    });
    const nextPre = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate: nextDate, action: "CHECK_IN" });
    await f.duty.acknowledgeSelf(ctx(), f.staffPrincipal, {
      centerId: f.center.id, workDate: nextDate, briefingRef: nextPre.briefing!.briefingRef, briefingRevision: nextPre.briefing!.revision,
    });
    const nextOpen = await f.timekeeping.checkInSelf(ctx(), f.staffPrincipal, f.center.id, nextAssignment.id);
    const nextBoard = await f.duty.getSelfBoard(f.staffPrincipal, { centerId: f.center.id, workDate: nextDate, action: "CHECK_OUT" });
    expect(nextBoard.gate.timekeepingSessionId).toBe(nextOpen.id);
    expect(nextBoard.checkoutException).toBeNull();
    expect(nextBoard.duties).toEqual([]);
    f.advance("2026-09-06T09:01:00.000Z");
    await f.timekeeping.checkOutSelf(ctx(), f.staffPrincipal);

    const exceptionAudits = (await db.prepare(`SELECT action,subject_id FROM audit_events WHERE subject_id IN (?,?) ORDER BY occurred_at,id`)
      .bind(first.id, second.id).all<{ action: string; subject_id: string }>()).results;
    expect(exceptionAudits.filter((row) => row.action === "WORKFORCE_STAFF_DUTY_CHECKOUT_EXCEPTION_REQUESTED")).toHaveLength(2);
    expect(exceptionAudits.filter((row) => row.action === "WORKFORCE_STAFF_DUTY_CHECKOUT_EXCEPTION_APPROVED")).toEqual([
      expect.objectContaining({ subject_id: second.id }),
    ]);
  });
});
