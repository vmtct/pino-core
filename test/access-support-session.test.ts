import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { assertSupportRequestAllowed, SupportSessionService } from "../src/modules/access-control/application/support-session-service";
import { WorkforceStaffMemberAccessProofProvider } from "../src/modules/workforce/application/staff-member-access-proof-provider";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforceSupportRequest } from "../src/transport/workforce/workforce-transport";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
const supportEnv = { ...env, STAFF_PASSWORD_PEPPER: "support-session-test-secret-at-least-thirty-two-characters" } as Env;
let access: AccessService;
let founder: AccessPrincipal;

beforeAll(async () => {
  access = new AccessService(db);
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "support-founder@pino.invalid");
  founder = await access.validatePrincipal({
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  });
});

describe("governed Staff support impersonation", () => {
  it("issues a 15-minute VIEW session for active Staff and blocks mutations at Core", async () => {
    const target = await seedStaff("support-view@pino.invalid");
    await grant(target.principal, ["staff.profile.view_self", "staff.profile.update_self"]);

    const context = actorContext(founder);
    const issued = await new SupportSessionService(db,"support-session-test-secret-at-least-thirty-two-characters",new WorkforceStaffMemberAccessProofProvider(db)).issue(context, founder, {
      subjectUserId: target.userId,
      mode: "VIEW",
      reason: "Investigate profile rendering",
    });

    expect(issued.subject).toMatchObject({
      userId: target.userId,
      staffMemberId: target.staffMemberId,
      externalProvider: "support",
      email: target.email,
    });
    const ttlMs = Date.parse(issued.expiresAt) - Date.now();
    expect(ttlMs).toBeGreaterThan(14 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(15 * 60 * 1000);

    const read = await executeWorkforceSupportRequest(supportEnv, { method: "GET", path: "profile" }, issued.token);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ data: { id: target.staffMemberId, email: target.email } });

    const write = await executeWorkforceSupportRequest(supportEnv, {
      method: "PATCH",
      path: "profile",
      body: { mobile: "0900000000" },
    }, issued.token);
    expect(write).toMatchObject({
      status: 403,
      body: { error: { code: "ACCESS_SUPPORT_SESSION_READ_ONLY" } },
    });
    expect(await db.prepare(`SELECT p.mobile FROM workforce_staff_members s LEFT JOIN person_staff_member_links l ON l.staff_member_id=s.id LEFT JOIN persons p ON p.id=l.person_id WHERE s.id=?`).bind(target.staffMemberId).first<{ mobile: string | null }>()).toMatchObject({ mobile: null });

    const [payload] = issued.token.split(".");
    const support = new SupportSessionService(db,"support-session-test-secret-at-least-thirty-two-characters",new WorkforceStaffMemberAccessProofProvider(db));
    await expect(support.resolve(`${payload}.***`)).rejects.toMatchObject({ code: "ACCESS_SUPPORT_SESSION_INVALID" });
    await expect(support.resolve(`${payload}.%`)).rejects.toMatchObject({ code: "ACCESS_SUPPORT_SESSION_INVALID" });
  });

  it("ACT uses target Staff permissions, attributes audit to the debugger, and rejects privileged targets", async () => {
    const target = await seedStaff("support-act@pino.invalid");
    const centerId = createCanonicalId<"center">();
    await grant(target.principal, ["staff.profile.view_self", "staff.profile.update_self"], "CENTER", centerId);

    const issued = await new SupportSessionService(db,"support-session-test-secret-at-least-thirty-two-characters",new WorkforceStaffMemberAccessProofProvider(db)).issue(actorContext(founder), founder, {
      subjectUserId: target.userId,
      mode: "ACT",
      reason: "Reproduce self-service profile update",
    });

    const write = await executeWorkforceSupportRequest(supportEnv, {
      method: "PATCH",
      path: "profile",
      body: { mobile: "0912345678" },
    }, issued.token);
    expect(write.status).toBe(200);
    expect(await db.prepare(`SELECT p.mobile FROM workforce_staff_members s LEFT JOIN person_staff_member_links l ON l.staff_member_id=s.id LEFT JOIN persons p ON p.id=l.person_id WHERE s.id=?`).bind(target.staffMemberId).first<{ mobile: string | null }>()).toMatchObject({ mobile: "+84912345678" });

    const audit = await db.prepare(`SELECT actor_id,payload_json FROM audit_events WHERE action='WORKFORCE_STAFF_SELF_PROFILE_UPDATED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1`)
      .bind(target.staffMemberId).first<{ actor_id: string | null; payload_json: string }>();
    expect(audit?.actor_id).toBe(founder.userId);
    expect(JSON.parse(audit!.payload_json)).toMatchObject({
      supportSessionId: issued.sessionId,
      supportMode: "ACT",
      supportSubjectUserId: target.userId,
      supportSubjectStaffMemberId: target.staffMemberId,
    });

    expect(() => assertSupportRequestAllowed("ACT", "POST", "availability/draft", "WORKFORCE"))
      .toThrow(expect.objectContaining({ code: "ACCESS_SUPPORT_SESSION_ACTION_NOT_ALLOWED" }));
    expect(() => assertSupportRequestAllowed("ACT", "POST", "profile/documents", "WORKFORCE"))
      .toThrow(expect.objectContaining({ code: "ACCESS_SUPPORT_SESSION_ACTION_NOT_ALLOWED" }));
    expect(() => assertSupportRequestAllowed("ACT", "POST", "pinoria/companions/feed", "TOS_LEARNING"))
      .toThrow(expect.objectContaining({ code: "ACCESS_SUPPORT_SESSION_ACTION_NOT_ALLOWED" }));

    const privileged = await seedStaff("support-manager-target@pino.invalid");
    await grant(privileged.principal, ["team.bo.access"]);
    await expect(new SupportSessionService(db,"support-session-test-secret-at-least-thirty-two-characters",new WorkforceStaffMemberAccessProofProvider(db)).issue(actorContext(founder), founder, {
      subjectUserId: privileged.userId,
      mode: "VIEW",
      reason: "Should not impersonate BO identities",
    })).rejects.toMatchObject({ code: "ACCESS_SUPPORT_SESSION_DENIED" });

    const supportService = new SupportSessionService(db,"support-session-test-secret-at-least-thirty-two-characters",new WorkforceStaffMemberAccessProofProvider(db));
    await supportService.revoke(actorContext(founder), issued.token, "Done debugging");
    await expect(supportService.resolve(issued.token)).rejects.toMatchObject({ code: "ACCESS_SUPPORT_SESSION_INVALID" });
  });

  it("revokes durably even after the debugger loses support authority", async () => {
    const debuggerUser = await seedStaff("support-revoke-debugger@pino.invalid");
    const target = await seedStaff("support-revoke-target@pino.invalid");
    const grantResult = await grant(debuggerUser.principal, ["team.bo.access", "access.support.impersonate"]);
    const supportService = new SupportSessionService(db,"support-session-test-secret-at-least-thirty-two-characters",new WorkforceStaffMemberAccessProofProvider(db));
    const issued = await supportService.issue(actorContext(debuggerUser.principal), debuggerUser.principal, {
      subjectUserId: target.userId,
      mode: "VIEW",
      reason: "Revocation after authority loss",
    });

    await access.removeRoleAssignment(actorContext(founder), founder, grantResult.assignmentId);
    await supportService.revoke(actorContext(debuggerUser.principal), issued.token, "Authority removed");
    const ended = await db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE action='ACCESS_SUPPORT_SESSION_ENDED' AND json_extract(payload_json,'$.supportSessionId')=?`)
      .bind(issued.sessionId).first<{ count: number }>();
    expect(Number(ended?.count ?? 0)).toBe(1);
    await expect(supportService.resolve(issued.token)).rejects.toMatchObject({ code: "ACCESS_SUPPORT_SESSION_INVALID" });
  });

  it("requires current BO entitlement in addition to support capability before issuance", async () => {
    const debuggerUser = await seedStaff("support-debugger-no-bo@pino.invalid");
    const target = await seedStaff("support-bo-target@pino.invalid");
    await grant(debuggerUser.principal, ["access.support.impersonate"]);

    const response = await executeBoAccessAsPrincipal(env, {
      method: "POST",
      path: "access/support-sessions",
      body: { subjectUserId: target.userId, mode: "VIEW", reason: "Direct issue should fail" },
    }, debuggerUser.principal);

    expect(response).toMatchObject({
      status: 403,
      body: { error: { code: "ACCESS_SURFACE_DENIED" } },
    });
  });

  it("expires independently of browser cookies", async () => {
    const target = await seedStaff("support-expiry@pino.invalid");
    await grant(target.principal, ["staff.profile.view_self"]);
    const t0 = new Date("2030-01-01T00:00:00.000Z");
    const issued = await new SupportSessionService(db,"support-session-test-secret-at-least-thirty-two-characters",new WorkforceStaffMemberAccessProofProvider(db), () => t0).issue(actorContext(founder), founder, {
      subjectUserId: target.userId,
      mode: "VIEW",
      reason: "Expiry contract",
    });
    await expect(new SupportSessionService(db,"support-session-test-secret-at-least-thirty-two-characters",new WorkforceStaffMemberAccessProofProvider(db), () => new Date("2030-01-01T00:16:00.000Z")).resolve(issued.token))
      .rejects.toMatchObject({ code: "ACCESS_SUPPORT_SESSION_INVALID" });
  });
});

async function seedStaff(email: string) {
  const staffMemberId = createCanonicalId<"staff_member">();
  const userId = createCanonicalId<"access_user">();
  const identityId = createCanonicalId();
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, email, email, at, at),
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',NULL,?,?,NULL)`).bind(identityId, userId, email, at),
  ]);
  const principal = await access.validatePrincipal({
    userId,
    staffMemberId,
    externalProvider: "local_password",
    externalSubject: `local-password:${userId}`,
    email,
  });
  return { userId, staffMemberId, principal, email };
}

async function grant(
  principal: AccessPrincipal,
  permissionKeys: string[],
  scopeType: "GLOBAL" | "CENTER" = "GLOBAL",
  scopeId: CanonicalId | null = null,
) {
  const role = await access.createRole(createRequestContext("development"), founder, {
    roleKey: `support-test-${principal.userId.slice(-8)}-${crypto.randomUUID().slice(0, 6)}`,
    displayName: "Support test role",
    permissionKeys,
  });
  const assignmentId = await access.assignRole(createRequestContext("development"), founder, {
    userId: principal.userId,
    roleId: role,
    scopeType,
    scopeId,
  });
  return { roleId: role, assignmentId };
}

function actorContext(principal: AccessPrincipal) {
  return {
    ...createRequestContext("development"),
    actor: {
      actorType: "user" as const,
      actorId: principal.userId,
      subject: principal.externalSubject,
      email: principal.email,
    },
  };
}
