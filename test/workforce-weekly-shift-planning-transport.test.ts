import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createPolicyDefinitionRegistry } from "../src/app/policy-definition-registry";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import { PolicyService } from "../src/modules/policy-center/application/policy-service";
import type { PolicyAuthorizer } from "../src/modules/policy-center/domain/policy";
import { WORKFORCE_AVAILABILITY_WINDOW_POLICY, WORKFORCE_PLANNING_WINDOW_POLICY } from "../src/modules/workforce/domain/policy";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforcePlanningAsPrincipal } from "../src/transport/workforce/workforce-planning-transport";

const db = env.DB;
let principal: AccessPrincipal;
let scopedPrincipal: AccessPrincipal;
let centerId: CanonicalId<"center">;
let termWeekId: CanonicalId<"term-week">;
let templateId: CanonicalId<"shift_template">;
let availableStaffId: CanonicalId<"staff_member">;
let availableSubmissionId: CanonicalId<"availability_submission">;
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
      permissionKeys: ["team.bo.access", "workforce.plan.view", "workforce.assignment.assign"],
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

    const policyAuthorizer: PolicyAuthorizer = { authorizeSurface: () => Promise.resolve(), authorize: () => Promise.resolve() };
    const policyService = new PolicyService(db, policyAuthorizer, createPolicyDefinitionRegistry(), () => new Date("2026-08-30T00:00:00.000Z"));
    for (const [definition, value] of [
      [WORKFORCE_AVAILABILITY_WINDOW_POLICY, { autoLock: { enabled: true, timeLocal: "20:00", daysBeforeWeekStart: 2 } }],
      [WORKFORCE_PLANNING_WINDOW_POLICY, { autoLock: { enabled: true, timeLocal: "20:00", daysBeforeWeekStart: 1 } }],
    ] as const) {
      const draft = await policyService.createDraft(context, principal, definition, { type: "GLOBAL", id: null }, { ...policyReplay(), value, changeReason: "Planning transport fixture" });
      await policyService.publish(context, principal, definition, draft.versionId, { ...policyReplay(), effectiveFrom: "2026-08-30T00:00:00.000Z", expectedRevision: draft.revision });
    }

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

    availableSubmissionId = await insertAvailability(availableStaffId, "SUBMITTED", "2026-10-06");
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

  it("bootstraps only manager-visible planning context without bo.operations.view", async () => {
    const response = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "bootstrap" }, scopedPrincipal);
    expect(response.status).toBe(200);
    const data = (response.body as { data: {
      centers: Array<{ id: string; canManageShiftTemplates: boolean; canEditPlanning: boolean }>;
      terms: Array<{ id: string; centerId: string }>;
      termWeeks: Array<{ id: string; termId: string }>;
    } }).data;
    expect(data.centers).toEqual([expect.objectContaining({ id: centerId, canManageShiftTemplates: false, canEditPlanning: false })]);
    expect(data.terms.some((item) => item.centerId === centerId)).toBe(true);
    expect(data.termWeeks.some((item) => item.id === termWeekId)).toBe(true);
  });

  it("JCS04 exposes audited operator void and excludes voided availability from active planning", async () => {
    const request = {
      method: "POST",
      path: `availability/${availableSubmissionId}/void`,
      idempotencyKey: "jcs04-availability-void",
      body: { reason: "Synthetic journey cleanup" },
    };
    const first = await executeWorkforcePlanningAsPrincipal(env, request, principal);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ data: { id: availableSubmissionId, status: "VOIDED", voidReason: "Synthetic journey cleanup" } });
    const retry = await executeWorkforcePlanningAsPrincipal(env, request, principal);
    expect(retry.status).toBe(200);

    const projection = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "weekly", body: { centerId, termWeekId } }, principal);
    expect(projection.status).toBe(200);
    const data = (projection.body as { data: { availability: Array<{ id: string }>; availabilityHistory: Array<{ id: string; status: string; voidReason: string | null }> } }).data;
    expect(data.availability.some((item) => item.id === availableSubmissionId)).toBe(false);
    expect(data.availabilityHistory).toEqual(expect.arrayContaining([expect.objectContaining({ id: availableSubmissionId, status: "VOIDED", voidReason: "Synthetic journey cleanup" })]));

    const denied = await executeWorkforcePlanningAsPrincipal(env, { ...request, idempotencyKey: "jcs04-denied" }, scopedPrincipal);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
    const audit = await db.prepare(`SELECT actor_id,count(*) count FROM audit_events WHERE action='WORKFORCE_AVAILABILITY_VOIDED' AND subject_id=? GROUP BY actor_id`).bind(availableSubmissionId).first<{ actor_id: string; count: number }>();
    expect(audit).toEqual({ actor_id: principal.userId, count: 1 });
  });

  it("governs ShiftTemplate create/list/status with permission, idempotency, and audit", async () => {
    const suffix = createCanonicalId().slice(-8);
    const createRequest = {
      method: "POST",
      path: "shift-templates",
      idempotencyKey: `shift-template-create-${suffix}`,
      body: { centerId, code: `EARLY-${suffix}`, displayLabel: "Ca sớm", startLocalTime: "08:00", endLocalTime: "10:00" },
    };
    const [first, retry] = await Promise.all([
      executeWorkforcePlanningAsPrincipal(env, createRequest, principal),
      executeWorkforcePlanningAsPrincipal(env, createRequest, principal),
    ]);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    const template = (first.body as { data: { id: CanonicalId<"shift_template">; status: string } }).data;
    expect((retry.body as { data: { id: string } }).data.id).toBe(template.id);

    const changedReplay = await executeWorkforcePlanningAsPrincipal(env, { ...createRequest, body: { ...createRequest.body, displayLabel: "Khác" } }, principal);
    expect(changedReplay.status).toBe(409);

    const listed = await executeWorkforcePlanningAsPrincipal(env, { method: "GET", path: "shift-templates", body: { centerId } }, principal);
    expect(listed.status).toBe(200);
    expect((listed.body as { data: Array<{ id: string }> }).data.some((item) => item.id === template.id)).toBe(true);

    const denied = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates", idempotencyKey: `denied-${suffix}`,
      body: { centerId, code: `DENIED-${suffix}`, displayLabel: "Denied", startLocalTime: "10:00", endLocalTime: "11:00" },
    }, scopedPrincipal);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });

    const statusRequest = {
      method: "POST", path: `shift-templates/${template.id}/status`, idempotencyKey: `shift-template-status-${suffix}`,
      body: { centerId, status: "INACTIVE" },
    };
    const [inactive, inactiveRetry] = await Promise.all([
      executeWorkforcePlanningAsPrincipal(env, statusRequest, principal),
      executeWorkforcePlanningAsPrincipal(env, statusRequest, principal),
    ]);
    expect(inactive.status).toBe(200);
    expect(inactiveRetry.status).toBe(200);
    expect(inactive.body).toMatchObject({ data: { id: template.id, status: "INACTIVE" } });

    const assignment = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "assignment", idempotencyKey: `inactive-assignment-${suffix}`,
      body: { staffMemberId: draftStaffId, centerId, workDate: "2026-10-10", shiftTemplateId: template.id, termWeekId },
    }, principal);
    expect(assignment.status).toBe(409);

    const receipts = await db.prepare(`SELECT command_scope,count(*) count FROM command_receipts WHERE subject_id=? AND command_scope LIKE 'workforce.shift_template.%' GROUP BY command_scope ORDER BY command_scope`).bind(template.id).all<{ command_scope: string; count: number }>();
    expect(receipts.results).toEqual([
      { command_scope: "workforce.shift_template.create", count: 1 },
      { command_scope: "workforce.shift_template.status", count: 1 },
    ]);
    const audits = await db.prepare(`SELECT action,actor_id FROM audit_events WHERE subject_id=? AND action LIKE 'WORKFORCE_SHIFT_TEMPLATE_%' ORDER BY action`).bind(template.id).all<{ action: string; actor_id: string }>();
    expect(audits.results).toEqual([
      { action: "WORKFORCE_SHIFT_TEMPLATE_CREATED", actor_id: principal.userId },
      { action: "WORKFORCE_SHIFT_TEMPLATE_STATUS_CHANGED", actor_id: principal.userId },
    ]);
  });

  it("rejects malformed ShiftTemplate windows and duplicate Center codes", async () => {
    const suffix = createCanonicalId().slice(-8);
    const bad = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates", idempotencyKey: `bad-${suffix}`,
      body: { centerId, code: `BAD-${suffix}`, displayLabel: "Bad", startLocalTime: "21:00", endLocalTime: "17:00" },
    }, principal);
    expect(bad.status).toBe(400);
    const good = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates", idempotencyKey: `good-${suffix}`,
      body: { centerId, code: `DUP-${suffix}`, displayLabel: "First", startLocalTime: "11:00", endLocalTime: "12:00" },
    }, principal);
    expect(good.status).toBe(201);
    const duplicate = await executeWorkforcePlanningAsPrincipal(env, {
      method: "POST", path: "shift-templates", idempotencyKey: `duplicate-${suffix}`,
      body: { centerId, code: `DUP-${suffix}`, displayLabel: "Second", startLocalTime: "12:00", endLocalTime: "13:00" },
    }, principal);
    expect(duplicate.status).toBe(409);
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
): Promise<CanonicalId<"availability_submission">> {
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
  return id;
}

let policyReplaySequence = 9000;
function policyReplay() {
  policyReplaySequence += 1;
  return {
    idempotencyKeyHash: policyReplaySequence.toString(16).padStart(64, "0"),
    requestFingerprint: (policyReplaySequence + 100000).toString(16).padStart(64, "0"),
  };
}
