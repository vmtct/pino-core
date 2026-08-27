import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";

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
let founderIdentity: VerifiedAccessIdentity;
let roleId: string;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(
    db,
    createRequestContext("development"),
    "bo-access-admin-founder@pino.invalid",
  );
  await ensurePermissionRegistry(db, createRequestContext("development"));
  founderUserId = bootstrap.founderUserId;
  const identity = await db.prepare(`
    SELECT provider_subject, normalized_email
    FROM access_user_external_identities
    WHERE user_id=? AND provider='cloudflare_access'
  `).bind(founderUserId).first<{ provider_subject: string | null; normalized_email: string }>();
  if (!identity) throw new Error("Founder external identity missing");
  founderIdentity = verifiedIdentity(identity.provider_subject ?? "bo-access-admin-founder-subject", identity.normalized_email);
});

describe("private BO access administration control plane", () => {
  it("exposes role and permission reads only through canonical AccessService authorization", async () => {
    const [roles, permissions] = await Promise.all([
      executeBoAccessRequest(env, { method: "GET", path: "access/roles" }, founderIdentity),
      executeBoAccessRequest(env, { method: "GET", path: "access/permissions" }, founderIdentity),
    ]);

    expect(roles.status).toBe(200);
    expect(permissions.status).toBe(200);
    expect((permissions.body as { data: Array<{ key: string }> }).data.map((item) => item.key)).toEqual(
      expect.arrayContaining(DAY_OF_LEARNING_PERMISSIONS),
    );
  });

  it("creates a least-privilege TOS learning operator role with exactly the reviewed permissions", async () => {
    const suffix = createCanonicalId<"access_role">().slice(-8);
    const response = await executeBoAccessRequest(env, {
      method: "POST",
      path: "access/roles",
      body: {
        roleKey: `tos-learning-operator-${suffix}`,
        displayName: "TOS Learning Operator",
        description: "Day-of-learning attendance, participation, arrival, roster, profile, and evidence operations",
        permissionKeys: DAY_OF_LEARNING_PERMISSIONS,
      },
    }, founderIdentity);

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

    const assigned = await executeBoAccessRequest(env, {
      method: "POST",
      path: "access/assignments",
      body: { userId: targetUserId, roleId, scopeType: "CENTER", scopeId: centerId },
    }, founderIdentity);
    expect(assigned.status).toBe(201);
    const assignmentId = (assigned.body as { data: { id: string } }).data.id;
    const row = await db.prepare(`
      SELECT user_id userId, role_id roleId, scope_type scopeType, scope_id scopeId, status
      FROM access_role_assignments WHERE id=?
    `).bind(assignmentId).first<{ userId: string; roleId: string; scopeType: string; scopeId: string; status: string }>();
    expect(row).toEqual({ userId: targetUserId, roleId, scopeType: "CENTER", scopeId: centerId, status: "active" });

    const selfAssignment = await executeBoAccessRequest(env, {
      method: "POST",
      path: "access/assignments",
      body: { userId: founderUserId, roleId, scopeType: "CENTER", scopeId: centerId },
    }, founderIdentity);
    expect(selfAssignment.status).toBe(403);
    expect(selfAssignment.body).toMatchObject({ error: { code: "ACCESS_PROTECTED_FOUNDER" } });
  });
});

function verifiedIdentity(subject: string, email: string): VerifiedAccessIdentity {
  return {
    provider: "cloudflare_access",
    subject,
    email,
    issuer: "https://pino.cloudflareaccess.com",
    audience: ["bo"],
    expiresAt: 4_102_444_800,
  };
}
