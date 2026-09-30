import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "staff-management-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
});
describe("BO Staff Management v1", () => {
  it("reads authorized operational Staff detail, updates it, and changes active status", async () => {
    const created = await executeBoAccessAsPrincipal(env, {
      method: "POST", path: "workforce/staff-onboarding", idempotencyKey: `staff-mgmt-${crypto.randomUUID()}`,
      body: { commandType: "ONBOARD_STAFF_RECORD_ONLY", staff: { displayLabel: "Minh Mentor", email: "minh@pino.invalid", mobile: "0901000000", department: "Piano", roleLabel: "Mentor", employmentType: "part-time", startDate: "2026-08-01", legalAddress: "PRIVATE" } },
    }, founder);
    expect(created.status).toBe(201);
    const staffMemberId = (created.body as { data: { staffMemberId: string } }).data.staffMemberId;

    const detail = await executeBoAccessAsPrincipal(env, { method: "GET", path: `workforce/staff-records/${staffMemberId}` }, founder);
    expect(detail.status).toBe(200);
    expect((detail.body as { data: Record<string, unknown> }).data).toMatchObject({ displayLabel: "Minh Mentor", email: "minh@pino.invalid", mobile: "0901000000", department: "Piano", roleLabel: "Mentor", status: "active" });
    const operational = (detail.body as { data: Record<string, unknown> }).data;
    expect(operational).toMatchObject({ legalAddress: "PRIVATE" });
    expect(operational).not.toHaveProperty("governmentId");
    expect(operational).not.toHaveProperty("governmentIdIssueDate");
    expect(operational).not.toHaveProperty("governmentIdIssuePlace");

    const updated = await executeBoAccessAsPrincipal(env, { method: "POST", path: `workforce/staff-records/${staffMemberId}`, body: { displayLabel: "Minh Piano", mobile: "0902000000", department: "Music" } }, founder);
    expect(updated.status).toBe(200);
    expect((updated.body as { data: Record<string, unknown> }).data).toMatchObject({ displayLabel: "Minh Piano", mobile: "0902000000", department: "Music" });

    const deactivated = await executeBoAccessAsPrincipal(env, { method: "POST", path: `workforce/staff-records/${staffMemberId}/status`, body: { status: "inactive" } }, founder);
    expect(deactivated.status).toBe(200);
    const row = await db.prepare(`SELECT status,display_label displayLabel,mobile,department FROM workforce_staff_members WHERE id=?`).bind(staffMemberId).first<{ status: string; displayLabel: string; mobile: string; department: string }>();
    expect(row).toEqual({ status: "inactive", displayLabel: "Minh Piano", mobile: "0902000000", department: "Music" });
  });

  it("manages Access role assignments and explicit user suspension separately from Staff status", async () => {
    const targetUserId = createCanonicalId<"access_user">();
    const targetAt = new Date().toISOString();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(targetUserId,targetAt,targetAt).run();
    const roleId = await access.createRole(createRequestContext("development"), founder, {
      roleKey: `staff-manager-target-${createCanonicalId<"access_role">().slice(-8)}`,
      displayName: "Staff manager target",
      permissionKeys: ["session.roster.view"],
    });
    const assignment = await executeBoAccessAsPrincipal(env, { method: "POST", path: "access/assignments", body: { userId: targetUserId, roleId, scopeType: "GLOBAL", scopeId: null } }, founder);
    expect(assignment.status).toBe(201);
    const assignmentId = (assignment.body as { data: { id: string } }).data.id;

    const removed = await executeBoAccessAsPrincipal(env, { method: "POST", path: "access/assignments/remove", body: { assignmentId } }, founder);
    expect(removed.status).toBe(200);
    expect(await db.prepare(`SELECT status FROM access_role_assignments WHERE id=?`).bind(assignmentId).first<{ status: string }>()).toEqual({ status: "removed" });

    const suspended = await executeBoAccessAsPrincipal(env, { method: "POST", path: "access/users/status", body: { userId: targetUserId, status: "suspended", reason: "Employment ended" } }, founder);
    expect(suspended.status).toBe(200);
    expect(await db.prepare(`SELECT status,suspension_reason reason FROM access_users WHERE id=?`).bind(targetUserId).first<{ status: string; reason: string }>())
      .toEqual({ status: "suspended", reason: "Employment ended" });

    const activated = await executeBoAccessAsPrincipal(env, { method: "POST", path: "access/users/status", body: { userId: targetUserId, status: "active" } }, founder);
    expect(activated.status).toBe(200);
    expect(await db.prepare(`SELECT status FROM access_users WHERE id=?`).bind(targetUserId).first<{ status: string }>()).toEqual({ status: "active" });
  });
});
