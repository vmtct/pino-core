import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";

const db = env.DB;
let access: AccessService;
let founder: AccessPrincipal;
let founderIdentity: VerifiedAccessIdentity;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "staff-management-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "cloudflare_access", externalSubject: "staff-management-founder", email: bootstrap.normalizedEmail };
  founderIdentity = verifiedIdentity(founder.externalSubject, founder.email);
});
describe("BO Staff Management v1", () => {
  it("reads only operational Staff detail, updates it, and changes active status", async () => {
    const created = await executeBoAccessRequest(env, {
      method: "POST", path: "workforce/staff-onboarding", idempotencyKey: `staff-mgmt-${crypto.randomUUID()}`,
      body: { commandType: "ONBOARD_STAFF_RECORD_ONLY", staff: { displayLabel: "Minh Mentor", email: "minh@pino.invalid", mobile: "0901000000", department: "Piano", roleLabel: "Mentor", employmentType: "part-time", startDate: "2026-08-01", legalAddress: "PRIVATE" } },
    }, founderIdentity);
    expect(created.status).toBe(201);
    const staffMemberId = (created.body as { data: { staffMemberId: string } }).data.staffMemberId;

    const detail = await executeBoAccessRequest(env, { method: "GET", path: `workforce/staff-records/${staffMemberId}` }, founderIdentity);
    expect(detail.status).toBe(200);
    expect((detail.body as { data: Record<string, unknown> }).data).toMatchObject({ displayLabel: "Minh Mentor", email: "minh@pino.invalid", mobile: "0901000000", department: "Piano", roleLabel: "Mentor", status: "active" });
    expect((detail.body as { data: Record<string, unknown> }).data).not.toHaveProperty("legalAddress");
    expect((detail.body as { data: Record<string, unknown> }).data).not.toHaveProperty("governmentId");

    const updated = await executeBoAccessRequest(env, { method: "POST", path: `workforce/staff-records/${staffMemberId}`, body: { displayLabel: "Minh Piano", mobile: "0902000000", department: "Music" } }, founderIdentity);
    expect(updated.status).toBe(200);
    expect((updated.body as { data: Record<string, unknown> }).data).toMatchObject({ displayLabel: "Minh Piano", mobile: "0902000000", department: "Music" });

    const deactivated = await executeBoAccessRequest(env, { method: "POST", path: `workforce/staff-records/${staffMemberId}/status`, body: { status: "inactive" } }, founderIdentity);
    expect(deactivated.status).toBe(200);
    const row = await db.prepare(`SELECT status,display_label displayLabel,mobile,department FROM workforce_staff_members WHERE id=?`).bind(staffMemberId).first<{ status: string; displayLabel: string; mobile: string; department: string }>();
    expect(row).toEqual({ status: "inactive", displayLabel: "Minh Piano", mobile: "0902000000", department: "Music" });
  });

  it("manages Access role assignments and explicit user suspension separately from Staff status", async () => {
    const targetUserId = await access.createUser(createRequestContext("development"), founder, { email: `staff-access-${crypto.randomUUID()}@pino.invalid` });
    const roleId = await access.createRole(createRequestContext("development"), founder, {
      roleKey: `staff-manager-target-${createCanonicalId<"access_role">().slice(-8)}`,
      displayName: "Staff manager target",
      permissionKeys: ["session.roster.view"],
    });
    const assignment = await executeBoAccessRequest(env, { method: "POST", path: "access/assignments", body: { userId: targetUserId, roleId, scopeType: "GLOBAL", scopeId: null } }, founderIdentity);
    expect(assignment.status).toBe(201);
    const assignmentId = (assignment.body as { data: { id: string } }).data.id;

    const removed = await executeBoAccessRequest(env, { method: "POST", path: "access/assignments/remove", body: { assignmentId } }, founderIdentity);
    expect(removed.status).toBe(200);
    expect(await db.prepare(`SELECT status FROM access_role_assignments WHERE id=?`).bind(assignmentId).first<{ status: string }>()).toEqual({ status: "removed" });

    const suspended = await executeBoAccessRequest(env, { method: "POST", path: "access/users/status", body: { userId: targetUserId, status: "suspended", reason: "Employment ended" } }, founderIdentity);
    expect(suspended.status).toBe(200);
    expect(await db.prepare(`SELECT status,suspension_reason reason FROM access_users WHERE id=?`).bind(targetUserId).first<{ status: string; reason: string }>())
      .toEqual({ status: "suspended", reason: "Employment ended" });

    const activated = await executeBoAccessRequest(env, { method: "POST", path: "access/users/status", body: { userId: targetUserId, status: "active" } }, founderIdentity);
    expect(activated.status).toBe(200);
    expect(await db.prepare(`SELECT status FROM access_users WHERE id=?`).bind(targetUserId).first<{ status: string }>()).toEqual({ status: "active" });
  });
});

function verifiedIdentity(subject: string, email: string): VerifiedAccessIdentity {
  return { provider: "cloudflare_access", subject, email, issuer: "https://pino.cloudflareaccess.com", audience: ["bo"], expiresAt: 4_102_444_800 };
}
