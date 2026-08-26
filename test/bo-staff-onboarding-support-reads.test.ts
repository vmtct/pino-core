import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, AccessUserStatus, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";

const db = env.DB;
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "bo-support-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "cloudflare_access",
    externalSubject: "bo-support-founder-subject",
    email: bootstrap.normalizedEmail,
  };
});

describe("BO staff onboarding support reads", () => {
  it("serves the bounded Access role catalog", async () => {
    const user = await provisionUser("bo-onboarding-roles", "active", ["team.bo.access", "access.role.view"]);
    const response = await executeBoAccessRequest(env, { method: "GET", path: "access/roles" }, user.identity);
    expect(response.status).toBe(200);
    const roles = (response.body as { data: Array<Record<string, unknown>> }).data;
    expect(roles.some((role) => role.roleKey !== undefined && role.displayName !== undefined)).toBe(true);
  });

  it("serves Access users with assignments for conflict checks", async () => {
    const user = await provisionUser("bo-onboarding-users", "active", ["team.bo.access", "access.user.view"]);
    const response = await executeBoAccessRequest(env, { method: "GET", path: "access/users" }, user.identity);
    expect(response.status).toBe(200);
    const users = (response.body as { data: Array<Record<string, unknown>> }).data;
    const target = users.find((entry) => entry.id === user.userId);
    expect(target).toMatchObject({
      id: user.userId,
      staffMemberId: null,
      status: "active",
      email: user.email,
    });
    expect(Array.isArray(target?.assignments)).toBe(true);
  });

  it("lets an unlinked BO admin list only broad Staff fields", async () => {
    const user = await provisionUser("bo-onboarding-staff", "active", ["team.bo.access", "staff.record.view"]);
    const staffMemberId = createCanonicalId<"staff_member">();
    const at = new Date().toISOString();
    await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,mobile,department,role_label,created_at,updated_at) VALUES(?,?,'active',?,?,?,?,?,?)`)
      .bind(staffMemberId, "Onboarding Staff", "private@pino.invalid", "0900000000", "Ops", "Mentor", at, at).run();
    const response = await executeBoAccessRequest(env, { method: "GET", path: "workforce/staff-records" }, user.identity);
    expect(response.status).toBe(200);
    const records = (response.body as { data: Array<Record<string, unknown>> }).data;
    const record = records.find((entry) => entry.id === staffMemberId);
    expect(record).toEqual({ id: staffMemberId, displayLabel: "Onboarding Staff", status: "active", department: "Ops", roleLabel: "Mentor" });
    expect(record).not.toHaveProperty("email");
    expect(record).not.toHaveProperty("mobile");
  });

  it("denies support reads without the owning feature permission", async () => {
    const user = await provisionUser("bo-onboarding-denied", "active", ["team.bo.access"]);
    const response = await executeBoAccessRequest(env, { method: "GET", path: "workforce/staff-records" }, user.identity);
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
  });
});

async function provisionUser(prefix: string, status: AccessUserStatus, permissionKeys: string[]) {
  const userId = createCanonicalId<"access_user">();
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `${prefix}-${userId}`;
  const email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,?,?,?)`).bind(userId, status, at, at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId, userId, subject, email, at, at),
  ]);
  const roleId = await access.createRole(createRequestContext("development"), founder, {
    roleKey: `${prefix}-${userId.slice(-8)}`,
    displayName: prefix,
    permissionKeys,
  });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return { userId, email, identity: verifiedIdentity(subject, email) };
}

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
