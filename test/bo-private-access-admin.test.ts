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
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "bo-private-admin-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founderIdentity = identity("bo-private-admin-founder-subject", bootstrap.normalizedEmail);
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "cloudflare_access",
    externalSubject: founderIdentity.subject,
    email: bootstrap.normalizedEmail,
  };
});

describe("private BO access administration", () => {
  it("creates and lists a role through canonical AccessService authorization", async () => {
    const roleKey = `tos-learning-${createCanonicalId<"access_role">().slice(-8)}`;
    const created = await executeBoAccessRequest(env, {
      method: "POST",
      path: "access/roles",
      body: {
        roleKey,
        displayName: "TOS Learning Operator",
        permissionKeys: ["session.roster.view", "session.attendance.submit"],
      },
    }, founderIdentity);

    expect(created.status).toBe(201);
    const listed = await executeBoAccessRequest(env, { method: "GET", path: "access/roles" }, founderIdentity);
    expect(listed.status).toBe(200);
    expect((listed.body as { data: Array<{ roleKey: string }> }).data.some((role) => role.roleKey === roleKey)).toBe(true);
  });

  it("assigns a role through the canonical role assignment service", async () => {
    const target = await createUser("bo-private-admin-target");
    const roleId = await access.createRole(createRequestContext("development"), founder, {
      roleKey: `attendance-${target.userId.slice(-8)}`,
      displayName: "Attendance Operator",
      permissionKeys: ["session.attendance.submit"],
    });

    const assigned = await executeBoAccessRequest(env, {
      method: "POST",
      path: "access/assignments",
      body: { userId: target.userId, roleId, scopeType: "GLOBAL" },
    }, founderIdentity);

    expect(assigned.status).toBe(201);
    const principal = await access.resolvePrincipal(target.identity);
    await expect(access.authorize(principal, "session.attendance.submit", {})).resolves.toBeUndefined();
  });

  it("requires BO surface entitlement in addition to role-admin permission", async () => {
    const caller = await createUser("bo-private-admin-no-bo");
    const roleId = await access.createRole(createRequestContext("development"), founder, {
      roleKey: `role-admin-${caller.userId.slice(-8)}`,
      displayName: "Role Admin Without BO Entry",
      permissionKeys: ["access.role.create"],
    });
    await access.assignRole(createRequestContext("development"), founder, {
      userId: caller.userId,
      roleId,
      scopeType: "GLOBAL",
      scopeId: null,
    });

    const response = await executeBoAccessRequest(env, {
      method: "POST",
      path: "access/roles",
      body: { roleKey: `denied-${caller.userId.slice(-8)}`, displayName: "Denied" },
    }, caller.identity);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
  });
});

async function createUser(prefix: string) {
  const userId = createCanonicalId<"access_user">();
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `${prefix}-${userId}`;
  const email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId, at, at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`).bind(identityId, userId, subject, email, at, at),
  ]);
  return { userId, identity: identity(subject, email) };
}

function identity(subject: string, email: string): VerifiedAccessIdentity {
  return {
    provider: "cloudflare_access",
    subject,
    email,
    issuer: "https://pino.cloudflareaccess.com",
    audience: ["bo"],
    expiresAt: 4_102_444_800,
  };
}
