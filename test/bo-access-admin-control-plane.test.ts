import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
const DAY_OF_LEARNING_PERMISSIONS = [
  "session.roster.view",
  "student.profile.view",
  "student.arrival.manage",
  "session.participation.manage",
  "session.attendance.submit",
  "session.evidence.submit",
].sort();

let founderUserId: string;
let founder: AccessPrincipal;
let roleId: string;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(
    db,
    createRequestContext("development"),
    "bo-access-admin-founder@pino.invalid",
  );
  await ensurePermissionRegistry(db, createRequestContext("development"));
  founderUserId = bootstrap.founderUserId;
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };
});

describe("private BO access administration control plane", () => {
  it("exposes role and permission reads only through canonical AccessService authorization", async () => {
    const [roles, permissions] = await Promise.all([
      executeBoAccessAsPrincipal(env, { method: "GET", path: "access/roles" }, founder),
      executeBoAccessAsPrincipal(env, { method: "GET", path: "access/permissions" }, founder),
    ]);

    expect(roles.status).toBe(200);
    expect(permissions.status).toBe(200);
    expect((permissions.body as { data: Array<{ key: string }> }).data.map((item) => item.key)).toEqual(
      expect.arrayContaining(DAY_OF_LEARNING_PERMISSIONS),
    );
  });

  it("creates a least-privilege TOS learning operator role with exactly the reviewed permissions", async () => {
    const suffix = createCanonicalId<"access_role">().slice(-8);
    const response = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: "access/roles",
      body: {
        roleKey: `tos-learning-operator-${suffix}`,
        displayName: "TOS Learning Operator",
        description: "Day-of-learning attendance, participation, arrival, roster, profile, and evidence operations",
        permissionKeys: DAY_OF_LEARNING_PERMISSIONS,
      },
    }, founder);

    expect(response.status).toBe(201);
    roleId = (response.body as { data: { id: string } }).data.id;
    const permissions = await db.prepare(`
      SELECT p.permission_key permissionKey
      FROM access_role_permissions rp
      JOIN access_permissions p ON p.id=rp.permission_id
      WHERE rp.role_id=?
      ORDER BY p.permission_key
    `).bind(roleId).all<{ permissionKey: string }>();
    expect(permissions.results.map((row) => row.permissionKey)).toEqual(DAY_OF_LEARNING_PERMISSIONS);
  });

  it("assigns the reviewed role at CENTER scope and preserves self-assignment protection", async () => {
    expect(roleId).toBeTruthy();
    const targetUserId = createCanonicalId<"access_user">();
    const centerId = createCanonicalId<"center">();
    const now = new Date().toISOString();
    await db.prepare(`
      INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)
      VALUES(?,NULL,'active',?,?)
    `).bind(targetUserId, now, now).run();

    const assigned = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: "access/assignments",
      body: { userId: targetUserId, roleId, scopeType: "CENTER", scopeId: centerId },
    }, founder);
    expect(assigned.status).toBe(201);
    const assignmentId = (assigned.body as { data: { id: string } }).data.id;
    const row = await db.prepare(`
      SELECT user_id userId, role_id roleId, scope_type scopeType, scope_id scopeId, status
      FROM access_role_assignments WHERE id=?
    `).bind(assignmentId).first<{ userId: string; roleId: string; scopeType: string; scopeId: string; status: string }>();
    expect(row).toEqual({ userId: targetUserId, roleId, scopeType: "CENTER", scopeId: centerId, status: "active" });

    const selfAssignment = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: "access/assignments",
      body: { userId: founderUserId, roleId, scopeType: "CENTER", scopeId: centerId },
    }, founder);
    expect(selfAssignment.status).toBe(403);
    expect(selfAssignment.body).toMatchObject({ error: { code: "ACCESS_PROTECTED_FOUNDER" } });
  });
});

  it("denies authenticated ordinary Staff BO role mutation before creating a role", async () => {
    const staffUserId = createCanonicalId<"access_user">();
    const now = new Date().toISOString();
    await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)")
      .bind(staffUserId, now, now).run();
    const staff: AccessPrincipal = {
      userId: staffUserId, staffMemberId: null, externalProvider: "local_password",
      externalSubject: `local-password:${staffUserId}`, email: "ordinary-staff-pap57@pino.invalid",
    };
    const roleKey = `pap57-denied-${createCanonicalId<"access_role">().slice(-8)}`;
    const result = await executeBoAccessAsPrincipal(env, {
      method: "POST", path: "access/roles",
      body: { roleKey, displayName: "Must Never Be Created", permissionKeys: [] },
    }, staff);
    expect(result.status).toBe(403);
    expect(result.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
    const row = await db.prepare("SELECT id FROM access_roles WHERE role_key=?").bind(roleKey).first();
    expect(row).toBeNull();
  });
