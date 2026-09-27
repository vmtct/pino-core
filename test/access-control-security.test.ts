import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const context = () => createRequestContext("development");
let service: AccessService;
let founder: AccessPrincipal;
let founderRoleId: CanonicalId<"access_role">;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, context(), "security-founder@pino.invalid");
  await ensurePermissionRegistry(db, context());
  service = new AccessService(db);
  founderRoleId = bootstrap.founderRoleId;
  founder = principal(bootstrap.founderUserId, null, bootstrap.normalizedEmail);
});

describe("Access Control security regressions", () => {
  it("rejects duplicate active role assignments", async () => {
    const user = await createUser("duplicate-assignment@pino.invalid");
    const roleId = await service.createRole(context(), founder, {
      roleKey: uniqueKey("duplicate-assignment"),
      displayName: "Duplicate assignment",
      permissionKeys: ["team.bo.access"],
    });
    await service.assignRole(context(), founder, { userId: user.userId, roleId, scopeType: "GLOBAL", scopeId: null });
    await expect(service.assignRole(context(), founder, { userId: user.userId, roleId, scopeType: "GLOBAL", scopeId: null })).rejects.toMatchObject({
      code: "ACCESS_ASSIGNMENT_CONFLICT",
      httpStatus: 409,
    });
  });

  it("applies role removal immediately without a long-lived permission snapshot", async () => {
    const user = await createUser("prompt-revocation@pino.invalid");
    const roleId = await service.createRole(context(), founder, {
      roleKey: uniqueKey("prompt-revocation"),
      displayName: "Prompt revocation",
      permissionKeys: ["team.bo.access", "access.user.view"],
    });
    const assignmentId = await service.assignRole(context(), founder, { userId: user.userId, roleId, scopeType: "GLOBAL", scopeId: null });

    await expect(service.authorizeSurface(user.principal, "BO", {})).resolves.toBeUndefined();
    await expect(service.authorize(user.principal, "access.user.view", {})).resolves.toBeUndefined();

    await service.removeRoleAssignment(context(), founder, assignmentId);
    await expect(service.authorizeSurface(user.principal, "BO", {})).rejects.toMatchObject({ code: "ACCESS_SURFACE_DENIED" });
    await expect(service.authorize(user.principal, "access.user.view", {})).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
  });

  it("lets team.bo.access open BO without granting unrelated feature actions", async () => {
    const user = await createUser("bo-entry-only@pino.invalid");
    const roleId = await service.createRole(context(), founder, {
      roleKey: uniqueKey("bo-entry-only"),
      displayName: "BO entry only",
      permissionKeys: ["team.bo.access"],
    });
    await service.assignRole(context(), founder, { userId: user.userId, roleId, scopeType: "GLOBAL", scopeId: null });

    await expect(service.authorizeSurface(user.principal, "BO", {})).resolves.toBeUndefined();
    await expect(service.authorize(user.principal, "workforce.plan.view", {})).rejects.toMatchObject({
      code: "ACCESS_PERMISSION_DENIED",
      details: { reason: "PERMISSION_NOT_GRANTED" },
    });
  });

  it("denies expired BO entitlement even while the assignment row remains active", async () => {
    const user = await createUser("expired-bo@pino.invalid");
    const roleId = await service.createRole(context(), founder, {
      roleKey: uniqueKey("expired-bo"),
      displayName: "Expired BO",
      permissionKeys: ["team.bo.access"],
    });
    await service.assignRole(context(), founder, {
      userId: user.userId,
      roleId,
      scopeType: "GLOBAL",
      scopeId: null,
      effectiveFrom: "2020-01-01T00:00:00.000Z",
      effectiveUntil: "2020-01-02T00:00:00.000Z",
    });

    await expect(service.authorizeSurface(user.principal, "BO", {}, null, "2026-08-20T00:00:00.000Z")).rejects.toMatchObject({
      code: "ACCESS_SURFACE_DENIED",
      details: { reason: "BO_ENTITLEMENT_REQUIRED" },
    });
  });

  it("blocks self-assignment and editing a role currently or prospectively assigned to the actor", async () => {
    const user = await createUser("self-escalation@pino.invalid");
    const adminRole = await service.createRole(context(), founder, {
      roleKey: uniqueKey("self-admin"),
      displayName: "Self escalation guard",
      permissionKeys: ["access.role.assign", "access.role.edit", "team.bo.access"],
    });
    await service.assignRole(context(), founder, { userId: user.userId, roleId: adminRole, scopeType: "GLOBAL", scopeId: null });
    const futureRole = await service.createRole(context(), founder, {
      roleKey: uniqueKey("future-role"),
      displayName: "Future role",
      permissionKeys: ["access.user.view"],
    });
    await service.assignRole(context(), founder, {
      userId: user.userId,
      roleId: futureRole,
      scopeType: "GLOBAL",
      scopeId: null,
      effectiveFrom: "2099-01-01T00:00:00.000Z",
    });

    await expect(service.assignRole(context(), user.principal, { userId: user.userId, roleId: futureRole, scopeType: "GLOBAL", scopeId: null })).rejects.toMatchObject({
      code: "ACCESS_PROTECTED_FOUNDER",
    });
    await expect(service.updateRole(context(), user.principal, futureRole, {
      permissionKeys: ["access.user.manage"],
      expectedUpdatedAt: "2099-01-01T00:00:00.000Z",
    })).rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });
  });

  it("requires permanent GLOBAL Founder assignments", async () => {
    const user = await createUser("scoped-founder@pino.invalid");
    const centerId = createCanonicalId<"center">();
    await expect(service.assignRole(context(), founder, {
      userId: user.userId,
      roleId: founderRoleId,
      scopeType: "CENTER",
      scopeId: centerId,
    })).rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });
    await expect(service.assignRole(context(), founder, {
      userId: user.userId,
      roleId: founderRoleId,
      scopeType: "GLOBAL",
      scopeId: null,
      effectiveUntil: "2099-01-01T00:00:00.000Z",
    })).rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });
  });

  it("does not count a future Founder assignment as a current recovery path", async () => {
    const futureFounder = await createUser("future-founder@pino.invalid");
    await service.assignRole(context(), founder, {
      userId: futureFounder.userId,
      roleId: founderRoleId,
      scopeType: "GLOBAL",
      scopeId: null,
      effectiveFrom: "2099-01-01T00:00:00.000Z",
    });
    const now = new Date().toISOString();
    const current = await db.prepare(`
      SELECT id FROM access_role_assignments
      WHERE user_id = ? AND role_id = ? AND status = 'active'
        AND effective_from <= ? AND (effective_until IS NULL OR effective_until > ?)
      LIMIT 1
    `).bind(founder.userId, founderRoleId, now, now).first<{ id: string }>();

    await expect(db.prepare(`UPDATE access_role_assignments SET status='removed' WHERE id=?`).bind(current!.id).run()).rejects.toThrow(/last active founder assignment/i);
    await expect(db.prepare(`UPDATE access_users SET status='suspended' WHERE id=?`).bind(founder.userId).run()).rejects.toThrow(/last active founder user/i);
  });

  it("requires optimistic concurrency for privileged role edits and emits no success audit on stale writes", async () => {
    const roleId = await service.createRole(context(), founder, {
      roleKey: uniqueKey("stale-role"),
      displayName: "Stale role",
      permissionKeys: ["access.user.view"],
    });
    const initial = await roleUpdatedAt(roleId);
    await service.updateRole(context(), founder, roleId, { displayName: "Fresh role", expectedUpdatedAt: initial });
    const updated = await roleUpdatedAt(roleId);
    expect(updated >= initial).toBe(true);

    const before = await auditCount("ACCESS_ROLE_UPDATED", roleId);
    await expect(service.updateRole(context(), founder, roleId, { displayName: "Stale overwrite", expectedUpdatedAt: initial })).rejects.toMatchObject({
      code: "PLATFORM_CONFLICT",
    });
    const after = await auditCount("ACCESS_ROLE_UPDATED", roleId);
    expect(after).toBe(before);
  });

  it("migrates the exact legacy student.profile.manage metadata to the JCS-01 registry definition", async () => {
    const canonical = await db.prepare(`SELECT display_label,description FROM access_permissions WHERE permission_key='student.profile.manage'`).first<{ display_label: string; description: string }>();
    await db.prepare(`UPDATE access_permissions SET display_label=?,description=? WHERE permission_key='student.profile.manage'`).bind(
      "Manage student identity",
      "Create canonical Student identity with Parent contact and Guardian relationship from the private BO intake surface.",
    ).run();

    await expect(ensurePermissionRegistry(db, context())).resolves.toBeUndefined();

    const reconciled = await db.prepare(`SELECT display_label,description FROM access_permissions WHERE permission_key='student.profile.manage'`).first<{ display_label: string; description: string }>();
    expect(reconciled).toEqual(canonical);
    const audit = await db.prepare(`SELECT payload_json FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' ORDER BY occurred_at DESC LIMIT 1`).first<{ payload_json: string }>();
    expect(JSON.parse(audit!.payload_json)).toMatchObject({
      permissionKey: "student.profile.manage",
      field: "displayLabel+description",
      mode: "approved-metadata-transition",
    });
  });

  it("rejects a partial student.profile.manage metadata drift instead of widening the approved transition", async () => {
    const canonical = await db.prepare(`SELECT display_label,description FROM access_permissions WHERE permission_key='student.profile.manage'`).first<{ display_label: string; description: string }>();
    await db.prepare(`UPDATE access_permissions SET display_label=? WHERE permission_key='student.profile.manage'`).bind("Manage student identity").run();
    try {
      await expect(ensurePermissionRegistry(db, context())).rejects.toMatchObject({ code: "ACCESS_BOOTSTRAP_CONFLICT" });
    } finally {
      await db.prepare(`UPDATE access_permissions SET display_label=?,description=? WHERE permission_key='student.profile.manage'`).bind(canonical!.display_label, canonical!.description).run();
    }
    await expect(ensurePermissionRegistry(db, context())).resolves.toBeUndefined();
  });

  it("fails closed when persisted permission metadata drifts from the canonical registry", async () => {
    const original = await db.prepare(`SELECT display_label FROM access_permissions WHERE permission_key='team.bo.access'`).first<{ display_label: string }>();
    await db.prepare(`UPDATE access_permissions SET display_label='DRIFTED' WHERE permission_key='team.bo.access'`).run();
    try {
      await expect(ensurePermissionRegistry(db, context())).rejects.toMatchObject({ code: "ACCESS_BOOTSTRAP_CONFLICT" });
    } finally {
      await db.prepare(`UPDATE access_permissions SET display_label=? WHERE permission_key='team.bo.access'`).bind(original!.display_label).run();
    }
    await expect(ensurePermissionRegistry(db, context())).resolves.toBeUndefined();
  });
});

async function createUser(email: string): Promise<{ userId: CanonicalId<"access_user">; principal: AccessPrincipal }> {
  const userId = createCanonicalId<"access_user">();
  const now = new Date().toISOString();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, now, now).run();
  return { userId, principal: principal(userId, null, email) };
}

async function roleUpdatedAt(roleId: CanonicalId<"access_role">): Promise<string> {
  const row = await db.prepare(`SELECT updated_at updatedAt FROM access_roles WHERE id=?`).bind(roleId).first<{ updatedAt: string }>();
  return row!.updatedAt;
}

async function auditCount(action: string, subjectId: CanonicalId): Promise<number> {
  const row = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action=? AND subject_id=?`).bind(action, subjectId).first<{ count: number }>();
  return Number(row?.count ?? 0);
}

function principal(userId: CanonicalId<"access_user">, staffMemberId: CanonicalId<"staff_member"> | null, email: string): AccessPrincipal {
  return {
    userId,
    staffMemberId,
    externalProvider: "local_password",
    externalSubject: `test-subject-${userId}`,
    email,
  };
}

function uniqueKey(prefix: string): string {
  return `${prefix}-${createCanonicalId().slice(-8)}`;
}
