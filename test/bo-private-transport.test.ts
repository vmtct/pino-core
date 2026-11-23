import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal, AccessUserStatus } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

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
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };
});

describe("private BO entitlement transport", () => {
  it("PAP-1752 / SCH-PARENTS-GUARDIANS rejects invalid canonical Center v4 and malformed IDs as bounded 400", async () => {
    const user = await provisionUser("pap1752-invalid-canonical", "active", ["team.bo.access"]);
    for (const centerId of ["00000000-0000-4000-8000-000000000099", "not-a-canonical-id"]) {
      for (const path of ["context", "identity/parents/directory"]) {
        const response = await executeBoAccessAsPrincipal(env, {method: "GET", path, resource: {centerId}}, user.principal);
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({error: {code: "PLATFORM_INVALID_INPUT"}});
        const serialized = JSON.stringify(response.body);
        expect(serialized).not.toContain("BO entitlement lookup failed");
        expect(serialized).not.toContain("Canonical IDs must be lowercase UUIDv7 strings");
        expect(serialized).not.toContain("parent_users");
      }
    }
  });

  it("returns a bounded BO context for a canonical User with team.bo.access", async () => {
    const user = await provisionUser("bo-context-success", "active", ["team.bo.access"]);

    const response = await executeBoAccessAsPrincipal(env, request, user.principal);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        userId: user.userId,
        email: user.email,
        staffMemberId: null,
        displayName: null,
        staffProfile: null,
        surface: "BO",
        entitled: true,
        permissionKeys: ["team.bo.access"],
      },
    });
    expect(Object.keys((response.body as { data: object }).data).sort()).toEqual([
      "displayName",
      "email",
      "entitled",
      "permissionKeys",
      "staffMemberId",
      "staffProfile",
      "surface",
      "userId",
    ]);
  });

  it("projects only bounded operational self identity for a linked BO user", async () => {
    const user = await provisionUser("bo-context-linked-self", "active", ["team.bo.access"]);
    const staffMemberId = createCanonicalId<"staff_member">();
    const personId = createCanonicalId<"person">();
    const at = new Date().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,legal_address,department,role_label,employment_type,created_at,updated_at) VALUES(?,?,'active',?,?,?,?,?,?,?)`)
        .bind(staffMemberId, "Văn Minh Trị", "private-profile@pino.invalid", "Private address", "Operations", "Manager", "FULL_TIME", at, at),
      db.prepare(`INSERT INTO persons(id,mobile,created_at,updated_at,version) VALUES(?,?,?, ?,1)`).bind(personId, "+84900000000", at, at),
      db.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)`).bind(staffMemberId, personId, at),
      db.prepare(`UPDATE access_users SET staff_member_id=?,updated_at=? WHERE id=?`).bind(staffMemberId, at, user.userId),
    ]);
    const principal = { ...user.principal, staffMemberId };

    const response = await executeBoAccessAsPrincipal(env, request, principal);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: {
      userId: user.userId,
      staffMemberId,
      displayName: "Văn Minh Trị",
      staffProfile: {
        displayName: "Văn Minh Trị",
        status: "active",
        department: "Operations",
        roleLabel: "Manager",
        employmentType: "FULL_TIME",
      },
    } });
    const payload = JSON.stringify(response.body);
    expect(payload).not.toContain("private-profile@pino.invalid");
    expect(payload).not.toContain("+84900000000");
    expect(payload).not.toContain("Private address");
  });

  it("denies a canonical User without team.bo.access", async () => {
    const user = await provisionUser("bo-context-no-entry", "active", ["access.user.view"]);

    const response = await executeBoAccessAsPrincipal(env, request, user.principal);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_SURFACE_DENIED" } });
  });

  it("denies an inactive canonical User", async () => {
    const user = await provisionUser("bo-context-suspended", "suspended", ["team.bo.access"]);

    const response = await executeBoAccessAsPrincipal(env, request, user.principal);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: { code: "ACCESS_USER_INACTIVE" } });
  });

  it("ignores client-supplied User and StaffMember identifiers when resolving the principal", async () => {
    const user = await provisionUser("bo-context-forged", "active", ["team.bo.access"]);
    const forgedUserId = createCanonicalId<"access_user">();
    const forgedStaffMemberId = createCanonicalId<"staff_member">();

    const response = await executeBoAccessAsPrincipal(env, {
      ...request,
      body: { userId: forgedUserId, staffMemberId: forgedStaffMemberId },
    }, user.principal);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ data: { userId: user.userId, staffMemberId: null } });
  });

  it("does not turn BO surface entry into feature authority", async () => {
    const user = await provisionUser("bo-context-entry-only", "active", ["team.bo.access"]);

    const response = await executeBoAccessAsPrincipal(env, request, user.principal);
    const principal = user.principal;

    expect(response.status).toBe(200);
    await expect(access.authorize(principal, "workforce.plan.view", {})).rejects.toMatchObject({
      code: "ACCESS_PERMISSION_DENIED",
      details: { reason: "PERMISSION_NOT_GRANTED" },
    });
  });

  it("preserves the distinct TOS entitlement behavior", async () => {
    const user = await provisionUser("bo-context-not-tos", "active", ["team.bo.access"]);
    const principal = user.principal;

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

    const response = await executeBoAccessAsPrincipal(env, { method: "POST", path: "centers", body:{centerKey:"not-approved"} }, user.principal);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ error: { code: "PLATFORM_NOT_FOUND" } });
  });

  it("requires explicit bounded authority for BO Session discovery", async () => {
    const user = await provisionUser("bo-session-discovery-denied", "active", ["team.bo.access", "bo.operations.view"]);

    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "sessions" }, user.principal);

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({
      error: { code: "ACCESS_PERMISSION_DENIED" },
    });
  });
});

async function provisionUser(prefix: string, status: AccessUserStatus, permissionKeys: string[]) {
  const userId = createCanonicalId<"access_user">();
  const email = `${prefix}-${userId.slice(-8)}@pino.invalid`;
  const at = new Date().toISOString();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,?,?,?)`).bind(userId, status, at, at).run();
  const roleId = await access.createRole(createRequestContext("development"), founder, { roleKey: `${prefix}-${userId.slice(-8)}`, displayName: prefix, permissionKeys });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  const principal: AccessPrincipal = { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email };
  return { userId, email, principal };
}
