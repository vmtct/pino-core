import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { DeliveryOperationalResponsibilitySessionProvider } from "../src/modules/delivery/application/operational-session-context-provider";
import { DeliveryStaffDutyBoardContextProvider } from "../src/modules/delivery/application/staff-duty-board-context-provider";
import { SessionService } from "../src/modules/delivery/application/session-service";
import { WorkforceOperationalSpaceTargetResolver } from "../src/modules/workforce/application/operational-space-target-resolver";
import { WorkforceStaffDutyGateService } from "../src/modules/workforce/application/staff-duty-gate-service";
import { WorkforceStaffDutyService } from "../src/modules/workforce/application/staff-duty-orchestration-service";
import { WorkforceShiftBriefingSource } from "../src/modules/workforce/application/staff-duty-source-adapters";
import { StaffDutySpaceInstanceService } from "../src/modules/workforce/application/staff-duty-space-instance-service";
import type { StaffDutyGateContext, StaffDutyObligation } from "../src/modules/workforce/domain/staff-duty";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const at = "2026-10-11T00:00:00.000Z";
const workDate = "2026-10-13";

interface Fixture {
  userId: CanonicalId<"access_user">;
  staffId: CanonicalId<"staff_member">;
  centerId: CanonicalId<"center">;
  assignmentId: CanonicalId<"shift_assignment">;
  spaceId: CanonicalId<"learning_space">;
  pathId: CanonicalId<"path_program">;
  runningClassId: CanonicalId<"running_class">;
  sessionId: CanonicalId<"session">;
  principal: AccessPrincipal;
}

describe("PAP-465 Space-aware Duty Board projection", () => {
  it("projects Space target, contributing class/session, timing and current briefing on the existing CHECK_IN board", async () => {
    const f = await setupFixture();
    await materialize(f);
    const service = dutyService(f, () => []);
    const board = await service.getSelfBoard(f.principal, { centerId: f.centerId, workDate, action: "CHECK_IN" });

    expect(board.phase).toBe("CHECK_IN");
    expect(board.timekeepingSession).toBeNull();
    expect(board.briefing).not.toBeNull();
    expect(board.spaceDuties).toEqual([
      expect.objectContaining({
        definitionRef: "TA_SPACE_SETUP",
        shiftAssignmentId: f.assignmentId,
        target: { type: "SPACE", id: f.spaceId, displayName: "PAP465 Studio" },
        timing: { startsLocal: `${workDate}T18:00`, endsLocal: `${workDate}T19:00` },
        sources: [expect.objectContaining({
          runningClass: { id: f.runningClassId, operationalName: "PAP465 Class" },
          rootSessionId: f.sessionId,
          sessionId: f.sessionId,
        })],
      }),
    ]);
  });

  it("PAP467 projects standalone replacement provenance through the Duty Board", async () => {
    const f = await setupFixture();
    const sessions = new SessionService(db);
    await sessions.cancel(createRequestContext("development"), f.sessionId, {
      expectedVersion: 1,
      cancelledByUserId: f.userId,
      reason: "PAP467 replacement board regression",
    });
    const replacement = await sessions.createStandalone(createRequestContext("development"), {
      centerId: f.centerId,
      pathProgramId: f.pathId,
      learningSpaceId: f.spaceId,
      localDate: workDate,
      windowStartsLocal: "18:00",
      windowEndsLocal: "19:00",
      replacementForSessionId: f.sessionId,
      createdByUserId: f.userId,
    });
    expect(replacement.runningClassId).toBeNull();

    await materialize(f);
    const board = await dutyService(f, () => []).getSelfBoard(f.principal, { centerId: f.centerId, workDate, action: "CHECK_IN" });
    expect(board.spaceDuties).toEqual([expect.objectContaining({
      target: { type: "SPACE", id: f.spaceId, displayName: "PAP465 Studio" },
      sources: [expect.objectContaining({
        runningClass: { id: f.runningClassId, operationalName: "PAP465 Class" },
        rootSessionId: f.sessionId,
        sessionId: replacement.id,
      })],
    })]);
  });

  it("fails closed on a stale briefing revision before CHECK_IN", async () => {
    const f = await setupFixture();
    const service = dutyService(f, () => []);
    const board = await service.getSelfBoard(f.principal, { centerId: f.centerId, workDate, action: "CHECK_IN" });
    expect(board.briefing).not.toBeNull();
    await expect(service.acknowledgeSelf(createRequestContext("development"), f.principal, {
      centerId: f.centerId,
      workDate,
      briefingRef: board.briefing!.briefingRef,
      briefingRevision: "0".repeat(64),
    })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CONFLICT" });
  });

  it("binds TIMED_MILESTONE and CHECK_OUT to the exact open TimekeepingSession while completion remains source-owned", async () => {
    const f = await setupFixture();
    await materialize(f);
    const timekeepingId = createCanonicalId<"timekeeping_session">();
    await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)`)
      .bind(timekeepingId, f.staffId, f.centerId, f.assignmentId, workDate, "2026-10-13T10:30:00.000Z", at, at).run();

    let settled = false;
    const service = dutyService(f, (ctx) => ctx.action === "CHECK_IN" ? [] : [{
      obligationId: `source:${f.sessionId}`,
      action: "TIMED_MILESTONE" as const,
      kind: "EVIDENCE" as const,
      timekeepingSessionId: timekeepingId,
      type: "CLEANUP_EVIDENCE",
      sourceDomain: "OPERATIONS",
      sourceRef: `session:${f.sessionId}:cleanup`,
      status: settled ? "SATISFIED" as const : "PENDING" as const,
      blocking: false,
      requiredBy: "SOURCE_SYSTEM",
      requiredAt: "2026-10-13T12:00:00.000Z",
      dueAt: "2026-10-13T12:15:00.000Z",
      blockingAt: null,
      milestoneRef: `session:${f.sessionId}:cleanup`,
      resolvedAt: settled ? "2026-10-13T12:05:00.000Z" : null,
      resolutionRef: settled ? `source:${f.sessionId}:cleanup:done` : null,
    }]);

    const timed = await service.getSelfBoard(f.principal, { centerId: f.centerId, workDate, action: "TIMED_MILESTONE" });
    expect(timed.timekeepingSession).toEqual({ id: timekeepingId, assignmentId: f.assignmentId, status: "OPEN", workDate, checkInAt: "2026-10-13T10:30:00.000Z" });
    expect(timed.spaceDuties).toHaveLength(1);
    expect(timed.duties[0]).toMatchObject({ sourceDomain: "OPERATIONS", status: "PENDING" });

    settled = true;
    const checkout = await service.getSelfBoard(f.principal, { centerId: f.centerId, workDate, action: "CHECK_OUT" });
    expect(checkout.phase).toBe("CHECK_OUT");
    expect(checkout.timekeepingSession?.id).toBe(timekeepingId);
    expect(checkout.duties[0]).toMatchObject({ sourceDomain: "OPERATIONS", status: "SATISFIED", resolutionRef: `source:${f.sessionId}:cleanup:done` });
  });

  it("rejects a timed board whose requested date does not match the exact open TimekeepingSession", async () => {
    const f = await setupFixture();
    const timekeepingId = createCanonicalId<"timekeeping_session">();
    await db.prepare(`INSERT INTO workforce_timekeeping_sessions(id,staff_member_id,center_id,assignment_id,work_date,status,check_in_at,check_out_at,close_mutation_id,created_at,updated_at) VALUES(?,?,?,?,?,'OPEN',?,NULL,NULL,?,?)`)
      .bind(timekeepingId, f.staffId, f.centerId, f.assignmentId, workDate, "2026-10-13T10:30:00.000Z", at, at).run();
    await expect(dutyService(f, () => []).getSelfBoard(f.principal, {
      centerId: f.centerId,
      workDate: "2026-10-14",
      action: "TIMED_MILESTONE",
    })).rejects.toMatchObject({ code: "WORKFORCE_TIMEKEEPING_CONFLICT" });
  });
});

function dutyService(f: Fixture, obligations: (ctx: StaffDutyGateContext) => readonly StaffDutyObligation[]) {
  const source = { sourceDomain: "OPERATIONS", listForGate: (ctx: StaffDutyGateContext) => Promise.resolve(obligations(ctx)) };
  return new WorkforceStaffDutyService(
    db,
    { authorize: () => Promise.resolve() },
    new WorkforceShiftBriefingSource(db),
    new WorkforceStaffDutyGateService([source]),
    { authorize: () => Promise.resolve() },
    () => new Date("2026-10-13T11:00:00.000Z"),
    undefined,
    new DeliveryStaffDutyBoardContextProvider(db),
  );
}

async function materialize(f: Fixture) {
  const resolver = new WorkforceOperationalSpaceTargetResolver(db, new DeliveryOperationalResponsibilitySessionProvider(db));
  return new StaffDutySpaceInstanceService(db, resolver, () => new Date("2026-10-11T05:00:00.000Z")).materialize(
    createRequestContext("development"),
    { shiftAssignmentId: f.assignmentId, definitionRef: "TA_SPACE_SETUP", actorUserId: f.userId },
  );
}

async function setupFixture(): Promise<Fixture> {
  const context = createRequestContext("development");
  const bootstrap = await ensureFounderBootstrap(db, context, `pap465-${createCanonicalId().slice(-8)}@pino.invalid`);
  const centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
  const pathId = createCanonicalId<"path_program">();
  const spaceId = createCanonicalId<"learning_space">();
  const runningClassId = createCanonicalId<"running_class">();
  const sessionId = createCanonicalId<"session">();
  const staffId = createCanonicalId<"staff_member">();
  const templateId = createCanonicalId<"shift_template">();
  const assignmentId = createCanonicalId<"shift_assignment">();
  const responsibilityId = createCanonicalId<"running_class_responsibility">();
  const code = createCanonicalId().slice(-8);

  await db.batch([
    db.prepare(`INSERT INTO path_programs(id,code,display_name,status,created_at,updated_at,version) VALUES(?,?,?,'ACTIVE',?,?,1)`).bind(pathId, `pap465-${code}`, `PAP465 ${code}`, at, at),
    db.prepare(`INSERT INTO learning_spaces(id,center_id,code,display_name,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,'PAP465 Studio',6,8,'ACTIVE',1,?,?)`).bind(spaceId, centerId, `studio-${code}`, at, at),
    db.prepare(`INSERT INTO running_classes(id,center_id,path_program_id,learning_space_id,operational_name,weekday_iso,window_starts_local,window_ends_local,delivery_topology,default_participation_minutes,optimal_concurrent_capacity,hard_concurrent_capacity,status,version,created_at,updated_at) VALUES(?,?,?,?,?,2,'18:00','19:00','FIXED_COHORT',60,6,8,'ACTIVE',1,?,?)`).bind(runningClassId, centerId, pathId, spaceId, "PAP465 Class", at, at),
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'PAP465 Staff','active',?,?)`).bind(staffId, at, at),
    db.prepare(`INSERT INTO workforce_shift_templates(id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES(?,?,?,'PAP465 Shift','17:30','21:00','ACTIVE',?,?)`).bind(templateId, centerId, `shift-${code}`, at, at),
  ]);
  await db.prepare(`INSERT INTO sessions(id,center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,delivery_topology,running_class_version,resolver_version,calendar_provenance_json,optimal_concurrent_capacity,hard_concurrent_capacity,learning_space_optimal_concurrent_capacity,learning_space_hard_concurrent_capacity,status,version,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'2026-10-13T11:00:00.000Z','2026-10-13T12:00:00.000Z','Asia/Ho_Chi_Minh','FIXED_COHORT',1,'PAP465_V1','[]',6,8,6,8,'SCHEDULED',1,?,?,?)`)
    .bind(sessionId, centerId, pathId, spaceId, runningClassId, workDate, `${workDate}T18:00`, `${workDate}T19:00`, bootstrap.founderUserId, at, at).run();
  await db.prepare(`INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,time_basis,coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at,term_week_id,status,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,cancellation_mutation_id,replaces_assignment_id,created_at,updated_at) VALUES(?,?,?,?,?,'SHIFT_TEMPLATE','FULL_SHIFT',?,?,?,?,?,NULL,'ACTIVE',?,?,NULL,NULL,NULL,NULL,NULL,?,?)`)
    .bind(assignmentId, staffId, centerId, workDate, templateId, `${workDate}T17:30`, `${workDate}T21:00`, JSON.stringify({ sourceType: 'SHIFT_TEMPLATE', shiftTemplateId: templateId }), bootstrap.founderUserId, at, bootstrap.founderUserId, at, at, at).run();
  await db.prepare(`INSERT INTO workforce_running_class_responsibilities(id,shift_assignment_id,role_type,running_class_id,status,version,assigned_by_user_id,assigned_at,cancelled_by_user_id,cancelled_at,cancellation_reason,created_at,updated_at) VALUES(?,?,'TEACHING_ASSISTANT',?,'ACTIVE',1,?,?,NULL,NULL,NULL,?,?)`)
    .bind(responsibilityId, assignmentId, runningClassId, bootstrap.founderUserId, at, at, at).run();

  return {
    userId: bootstrap.founderUserId,
    staffId,
    centerId,
    assignmentId,
    spaceId,
    pathId,
    runningClassId,
    sessionId,
    principal: { userId: bootstrap.founderUserId, staffMemberId: staffId, externalProvider: "local_password", externalSubject: `pap465-${code}`, email: `pap465-${code}@pino.invalid` },
  };
}
