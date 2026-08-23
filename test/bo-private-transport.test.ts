import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, AccessUserStatus, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";

const db = env.DB;
const request = { method: "GET", path: "context" };
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "bo-transport-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "cloudflare_access",
    externalSubject: "bo-transport-founder-subject",
    email: bootstrap.normalizedEmail,
  };
});

describe("private BO entitlement transport", () => {
  it("returns a bounded BO context for a canonical User with team.bo.access", async () => {
    const user = await provisionUser("bo-context-success", "active", ["team.bo.access"]);

    const response = await executeBoAccessRequest(env, request, user.identity);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        userId: user.userId,
        email: user.email,
        staffMemberId: null,
        surface: "BO",
        entitled: true,
      },
    });
    expect(Object.keys((response.body as { data: object }).data).sort()).toEqual([
      "email",
      "entitled",
      "staffMemberId",
      "surface",
      "userId",
    ]);
  });

  it("denies a canonical User without team.bo.access", async () => {
    const user = await provisionUser("bo-context-no-entry", "active", ["access.user.view"]);

    const response = await executeBoAccessRequest(env, request, user.identity);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
  });

  it("denies an unknown verified Cloudflare Access identity without provisioning it", async () => {
    const identity = verifiedIdentity("bo-context-unknown", "bo-context-unknown@pino.invalid");
    const before = await userCount();

    const response = await executeBoAccessRequest(env, request, identity);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_PRINCIPAL_UNKNOWN" } });
    expect(await userCount()).toBe(before);
  });

  it("denies an inactive canonical User", async () => {
    const user = await provisionUser("bo-context-suspended", "suspended", ["team.bo.access"]);

    const response = await executeBoAccessRequest(env, request, user.identity);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_USER_INACTIVE" } });
  });

  it("ignores client-supplied User and StaffMember identifiers when resolving the principal", async () => {
    const user = await provisionUser("bo-context-forged", "active", ["team.bo.access"]);
    const forgedUserId = createCanonicalId<"access_user">();
    const forgedStaffMemberId = createCanonicalId<"staff_member">();

    const response = await executeBoAccessRequest(env, {
      ...request,
      body: { userId: forgedUserId, staffMemberId: forgedStaffMemberId },
    }, user.identity);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: { userId: user.userId, staffMemberId: null } });
  });

  it("does not turn BO surface entry into feature authority", async () => {
    const user = await provisionUser("bo-context-entry-only", "active", ["team.bo.access"]);

    const response = await executeBoAccessRequest(env, request, user.identity);
    const principal = await access.resolvePrincipal(user.identity);

    expect(response.status).toBe(200);
    await expect(access.authorize(principal, "workforce.plan.view", {})).rejects.toMatchObject({
      code: "ACCESS_PERMISSION_DENIED",
      details: { reason: "PERMISSION_NOT_GRANTED" },
    });
  });

  it("preserves the distinct TOS entitlement behavior", async () => {
    const user = await provisionUser("bo-context-not-tos", "active", ["team.bo.access"]);
    const principal = await access.resolvePrincipal(user.identity);

    await expect(access.authorizeSurface(principal, "TOS", {}, null)).rejects.toMatchObject({
      code: "ACCESS_SURFACE_DENIED",
      details: { reason: "TOS_STAFF_REQUIRED" },
    });
  });

  it("does not expose BO or Founder private transports through public fetch", async () => {
    const [boResponse, founderResponse] = await Promise.all([
      SELF.fetch("https://core.test/internal/bo/context"),
      SELF.fetch("https://core.test/internal/founder/running-classes"),
    ]);

    expect(boResponse.status).toBe(404);
    expect(founderResponse.status).toBe(404);
  });

  it("keeps Center mutation outside the governed BO surface", async () => {
    const user = await provisionUser("bo-context-bounded", "active", ["team.bo.access"]);

    const response = await executeBoAccessRequest(env, { method: "POST", path: "centers", body:{centerKey:"not-approved"} }, user.identity);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ error: { code: "PLATFORM_NOT_FOUND" } });
  });

  it("makes retired BO learner reads explicitly unavailable after authorization", async () => {
    const user = await provisionUser("bo-a0-boundary", "active", ["team.bo.access", "bo.operations.view"]);

    const response = await executeBoAccessRequest(env, { method: "GET", path: "sessions" }, user.identity);

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      error: { code: "LEARNER_DELIVERY_REBASE_IN_PROGRESS" },
    });
  });
});

async function provisionUser(prefix: string, status: AccessUserStatus, permissionKeys: string[]) {
  const userId = createCanonicalId<"access_user">();
  const identityId = createCanonicalId<"access_external_identity">();
  const subject = `${prefix}-${userId}`;
  const email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,?,?,?)`)
      .bind(userId, status, at, at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',?,?,?,?)`)
      .bind(identityId, userId, subject, email, at, at),
  ]);
  const roleId = await access.createRole(createRequestContext("development"), founder, {
    roleKey: `${prefix}-${userId.slice(-8)}`,
    displayName: prefix,
    permissionKeys,
  });
  await access.assignRole(createRequestContext("development"), founder, {
    userId,
    roleId,
    scopeType: "GLOBAL",
    scopeId: null,
  });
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

async function userCount(): Promise<number> {
  const row = await db.prepare("SELECT count(*) count FROM access_users").first<{ count: number }>();
  return Number(row?.count ?? 0);
}
