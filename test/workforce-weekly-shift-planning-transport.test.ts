import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforcePlanningAsPrincipal } from "../src/transport/workforce/workforce-planning-transport";

const db = env.DB;
let principal: AccessPrincipal;
let scopedPrincipal: AccessPrincipal;
let centerId: CanonicalId<"center">;
let termWeekId: CanonicalId<"term-week">;
let templateId: CanonicalId<"shift_template">;
let lifecycleTemplateId: CanonicalId<"shift_template">;
let lifecycleAssignmentId: CanonicalId<"shift_assignment">;
let availableStaffId: CanonicalId<"staff_member">;
let draftStaffId: CanonicalId<"staff_member">;

describe("private Workforce weekly planning transport", () => {
  beforeAll(async () => {
    const context = createRequestContext("development");
    const bootstrap = await ensureFounderBootstrap(db, context, "weekly-planning-founder@pino.invalid");
    await ensurePermissionRegistry(db, context);
    principal = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
    centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;

    const access = new AccessService(db);
    const founderPrincipal = principal;
    const scopedUserId = createCanonicalId<"access_user">();
    const scopedEmail = `weekly-center-manager-${scopedUserId.slice(-8)}@pino.invalid`;
    const scopedAt = "2026-08-30T00:00:00.000Z";
    await db.batch([
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(scopedUserId, scopedAt, scopedAt),
    ]);
    const scopedRoleId = await access.createRole(context, founderPrincipal, {
      roleKey: `weekly-center-manager-${scopedUserId.slice(-8)}`,
      displayName: "Weekly Center Manager",
      permissionKeys: ["team.bo.access", "workforce.plan.view", "workforce.assignment.assign", "workforce.shift_template.manage"],
    });
    await access.assignRole(context, founderPrincipal, { userId: scopedUserId, roleId: scopedRoleId, scopeType: "CENTER", scopeId: centerId });
    scopedPrincipal = { userId: scopedUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${scopedUserId}`, email: scopedEmail };
    const cycles = new OperatingCycleService(
      new D1OperatingCycleRepository(db),
      new CenterService(new D1CenterRepository(db)),
    );
    const term = await cycles.createTerm({
      centerId,
      code: `WEEKLY-${createCanonicalId().slice(-8)}`,
      displayName: "Weekly Planning",
      startDate: "2026-10-01",
      endDate: "2026-10-31",
    });
    termWeekId = (await cycles.createTermWeek({
      termId: term.id,
      code: "W01",
      ordinal: 1,
      startDate: "2026-10-05",
      endDate: "2026-10-11",
      rhythmKey: "BUILD",
    })).id;

    availableStaffId = await insertStaff("Available Staff", "active");
    draftStaffId = await insertStaff("Draft Staff", "active");
    await insertStaff("Inactive Staff", "inactive");

    templateId = createCanonicalId<"shift_template">();
    const at = "2026-08-30T00:00:00.000Z";
    await db.prepare(`
      INSERT INTO workforce_shift_templates(
        id,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at
      ) VALUES(?,?,?,'Evening','17:30','21:00','ACTIVE',?,?)
    `).bind(templateId, centerId, `EV-${templateId.slice(-8)}`, at, at).run();

    await insertAvailability(availableStaffId, "SUBMITTED", "2026-10-06");
    await insertAvailability(draftStaffId, "DRAFT", "2026-10-07");
  });

  it("returns the bounded weekly projection and excludes DRAFT availability/PII", async () => {
    const response = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET",
      path: "weekly",
      body: { centerId, termWeekId },
    }, principal);

    expect(response.status).toBe(200);
    const data = (response.body as { data: {
      staff: Array<Record<string, unknown>>;
      templates: Array<{ id: string }>;
      availability: Array<{ staffMemberId: string; status: string }>;
    } }).data;
    expect(data.templates.some((item) => item.id === templateId)).toBe(true);
    expect(data.availability).toEqual([
      expect.objectContaining({ staffMemberId: availableStaffId, status: "SUBMITTED" }),
    ]);
    expect(data.availability.some((item) => item.staffMemberId === draftStaffId)).toBe(false);
    expect(data.staff.some((item) => item.id === availableStaffId)).toBe(true);
    expect(data.staff.every((item) => Object.keys(item).sort().join(",") === "displayLabel,id")).toBe(true);
  });

  it("JCS02-TC01 creates a discoverable ACTIVE ShiftTemplate through the BO transport", async () => {
    const created = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "shift-templates",
      body: {
        centerId,
        code: `JCS02-${createCanonicalId().slice(-8)}`,
        displayLabel: "JCS02 Evening",
        startLocalTime: "16:30",
        endLocalTime: "20:30",
      },
    }, scopedPrincipal);
    expect(created.status).toBe(201);
    const template = (created.body as { data: { id: CanonicalId<"shift_template">; status: string } }).data;
    lifecycleTemplateId = template.id;
    expect(template.status).toBe("ACTIVE");

    const listed = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET",
      path: "shift-templates",
      body: { centerId },
    }, scopedPrincipal);
    expect(listed.status).toBe(200);
    expect((listed.body as { data: Array<{ id: string; status: string }> }).data).toContainEqual(
      expect.objectContaining({ id: lifecycleTemplateId, status: "ACTIVE" }),
    );

    const planning = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET",
      path: "weekly",
      body: { centerId, termWeekId },
    }, scopedPrincipal);
    expect((planning.body as { data: { templates: Array<{ id: string }> } }).data.templates.some((item) => item.id === lifecycleTemplateId)).toBe(true);
  });

  it("JCS02-TC03 cancels the assignment then excludes an INACTIVE template from new planning", async () => {
    const created = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "assignment",
      idempotencyKey: `jcs02-assignment-${createCanonicalId()}`,
      body: {
        staffMemberId: draftStaffId,
        centerId,
        workDate: "2026-10-10",
        shiftTemplateId: lifecycleTemplateId,
        termWeekId,
      },
    }, scopedPrincipal);
    expect(created.status).toBe(201);
    lifecycleAssignmentId = (created.body as { data: { id: CanonicalId<"shift_assignment"> } }).data.id;

    const cancelled = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "assignment/cancel",
      idempotencyKey: `jcs02-cancel-${createCanonicalId()}`,
      body: { assignmentId: lifecycleAssignmentId, reason: "JCS02 cleanup" },
    }, scopedPrincipal);
    expect(cancelled.body).toMatchObject({ data: { id: lifecycleAssignmentId, status: "CANCELLED" } });

    const inactive = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: `shift-templates/${lifecycleTemplateId}/status`,
      body: { centerId, status: "INACTIVE" },
    }, scopedPrincipal);
    expect(inactive.status).toBe(200);
    expect(inactive.body).toMatchObject({ data: { id: lifecycleTemplateId, status: "INACTIVE" } });

    const planning = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET",
      path: "weekly",
      body: { centerId, termWeekId },
    }, scopedPrincipal);
    const projection = (planning.body as { data: { templates: Array<{ id: string }>; assignments: Array<{ id: string; status: string }> } }).data;
    expect(projection.templates.some((item) => item.id === lifecycleTemplateId)).toBe(false);
    expect(projection.assignments).toContainEqual(expect.objectContaining({ id: lifecycleAssignmentId, status: "CANCELLED" }));

    const listed = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET",
      path: "shift-templates",
      body: { centerId },
    }, scopedPrincipal);
    expect((listed.body as { data: Array<{ id: string; status: string }> }).data).toContainEqual(
      expect.objectContaining({ id: lifecycleTemplateId, status: "INACTIVE" }),
    );
  });

  it("creates and cancels canonical assignments through the private BO contract", async () => {
    const created = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "assignment",
      idempotencyKey: "weekly-create-existing-flow",
      body: {
        staffMemberId: availableStaffId,
        centerId,
        workDate: "2026-10-06",
        shiftTemplateId: templateId,
        termWeekId,
      },
    }, principal);
    expect(created.status).toBe(201);
    const assignment = (created.body as { data: { id: CanonicalId<"shift_assignment">; status: string } }).data;
    expect(assignment.status).toBe("ACTIVE");

    const cancelled = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "assignment/cancel",
      idempotencyKey: "weekly-cancel-existing-flow",
      body: { assignmentId: assignment.id, reason: "Planning correction" },
    }, principal);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({
      data: { id: assignment.id, status: "CANCELLED", cancellationReason: "Planning correction" },
    });
  });

  it("requires Idempotency-Key for every assignment mutation", async () => {
    const denied = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST",
      path: "assignment",
      body: { staffMemberId: draftStaffId, centerId, workDate: "2026-10-10", shiftTemplateId: templateId, termWeekId },
    }, principal);
    expect(denied.status).toBe(400);
    expect(denied.body).toMatchObject({ error: { code: "PLATFORM_INVALID_INPUT" } });
  });

  it("converges retried assignment mutations through canonical command receipts", async () => {
    const createRequest = {
      method: "POST",
      path: "assignment",
      idempotencyKey: `weekly-create-replay-${createCanonicalId()}`,
      body: { staffMemberId: draftStaffId, centerId, workDate: "2026-10-08", shiftTemplateId: templateId, termWeekId },
    };
    const [firstCreate, secondCreate] = await Promise.all([
      executeWorkforcePlanningAsPrincipal(env, createRequest, principal),
      executeWorkforcePlanningAsPrincipal(env, createRequest, principal),
    ]);
    expect(firstCreate.status).toBe(201);
    expect(secondCreate.status).toBe(201);
    const firstAssignment = (firstCreate.body as { data: { id: CanonicalId<"shift_assignment"> } }).data;
    const secondAssignment = (secondCreate.body as { data: { id: CanonicalId<"shift_assignment"> } }).data;
    expect(secondAssignment.id).toBe(firstAssignment.id);

    const changedCreate = await executeWorkforcePlanningAsPrincipal(env, {
      ...createRequest,
      body: { ...createRequest.body, workDate: "2026-10-09" },
    }, principal);
    expect(changedCreate.status).toBe(409);
    expect(changedCreate.body).toMatchObject({ error: { code: "WORKFORCE_SHIFT_CONFLICT" } });

    const cancelRequest = {
      method: "POST",
      path: "assignment/cancel",
      idempotencyKey: `weekly-cancel-replay-${createCanonicalId()}`,
      body: { assignmentId: firstAssignment.id, reason: "Replay-safe cancellation" },
    };
    const [firstCancel, secondCancel] = await Promise.all([
      executeWorkforcePlanningAsPrincipal(env, cancelRequest, principal),
      executeWorkforcePlanningAsPrincipal(env, cancelRequest, principal),
    ]);
    expect(firstCancel.status).toBe(200);
    expect(secondCancel.status).toBe(200);
    expect((secondCancel.body as { data: { id: string } }).data.id).toBe(firstAssignment.id);

    const changedCancel = await executeWorkforcePlanningAsPrincipal(env, {
      ...cancelRequest,
      body: { assignmentId: firstAssignment.id, reason: "Different reason" },
    }, principal);
    expect(changedCancel.status).toBe(409);

    const receipts = await db.prepare(`SELECT command_scope,count(*) count FROM command_receipts WHERE subject_id=? AND command_scope LIKE 'workforce.assignment.%' GROUP BY command_scope ORDER BY command_scope`).bind(firstAssignment.id).all<{ command_scope: string; count: number }>();
    expect(receipts.results).toEqual([
      { command_scope: "workforce.assignment.cancel", count: 1 },
      { command_scope: "workforce.assignment.create", count: 1 },
    ]);
    const audits = await db.prepare(`SELECT action,count(*) count FROM audit_events WHERE subject_id=? AND action LIKE 'WORKFORCE_SHIFT_ASSIGNMENT_%' GROUP BY action ORDER BY action`).bind(firstAssignment.id).all<{ action: string; count: number }>();
    expect(audits.results).toEqual([
      { action: "WORKFORCE_SHIFT_ASSIGNMENT_CANCELLED", count: 1 },
      { action: "WORKFORCE_SHIFT_ASSIGNMENT_CREATED", count: 1 },
    ]);
  });

  it("enforces real CENTER-scoped planner authority", async () => {
    const allowed = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, scopedPrincipal);
    expect(allowed.status).toBe(200);

    const otherCenterId = createCanonicalId<"center">();
    const denied = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId: otherCenterId, termWeekId } }, scopedPrincipal);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
  });

  it("fails closed for unknown Access identity and is not exposed by public fetch", async () => {
    const unknown: AccessPrincipal = { userId: createCanonicalId<"access_user">(), staffMemberId: null, externalProvider: "local_password", externalSubject: "local-password:unknown-weekly-planning", email: "unknown-weekly-planning@pino.invalid" };
    const denied = await executeWorkforcePlanningAsPrincipal(env, {
      method: "GET",
      path: "weekly",
      body: { centerId, termWeekId },
    }, unknown);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_PRINCIPAL_UNKNOWN" } });

    const publicResponse = await SELF.fetch("https://core.test/internal/workforce/planning/weekly");
    expect(publicResponse.status).toBe(404);
  });
});

async function insertStaff(label: string, status: "active" | "inactive"): Promise<CanonicalId<"staff_member">> {
  const id = createCanonicalId<"staff_member">();
  const at = "2026-08-30T00:00:00.000Z";
  await db.prepare(`
    INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at)
    VALUES(?,?,?,?,?)
  `).bind(id, label, status, at, at).run();
  return id;
}

async function insertAvailability(
  staffMemberId: CanonicalId<"staff_member">,
  status: "DRAFT" | "SUBMITTED",
  workDate: string,
): Promise<void> {
  const id = createCanonicalId<"availability_submission">();
  const at = "2026-08-30T00:00:00.000Z";
  await db.prepare(`
    INSERT INTO workforce_availability_submissions(
      id,staff_member_id,center_id,term_week_id,status,version,last_mutation_id,
      submitted_at,created_at,updated_at
    ) VALUES(?,?,?,?,'DRAFT',1,?,NULL,?,?)
  `).bind(
    id,
    staffMemberId,
    centerId,
    termWeekId,
    createCanonicalId<"workforce_mutation">(),
    at,
    at,
  ).run();
  await db.prepare(`
    INSERT INTO workforce_availability_items(submission_id,work_date,shift_template_id,created_at)
    VALUES(?,?,?,?)
  `).bind(id, workDate, templateId, at).run();
  if (status === "SUBMITTED") {
    await db.prepare(`
      UPDATE workforce_availability_submissions
      SET status='SUBMITTED', version=2, last_mutation_id=?, submitted_at=?, updated_at=?
      WHERE id=? AND status='DRAFT' AND version=1
    `).bind(createCanonicalId<"workforce_mutation">(), at, at, id).run();
  }
}
