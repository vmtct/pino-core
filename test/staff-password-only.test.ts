import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { StaffPasswordAdminService } from "../src/modules/access-control/application/staff-password-admin-service";
import {
  prepareNewStaffPasswordCredential,
  prepareStaffPasswordMaterial,
  StaffPasswordService,
} from "../src/modules/access-control/application/staff-password-service";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { prepareActiveStaffMemberCommitGuard, requireActiveStaffMember } from "../src/modules/workforce/application/staff-record-creation";

const db = env.DB;
const pepper = "password-only-test-pepper-that-is-at-least-thirty-two-characters";
const now = "2026-09-28T06:30:00.000Z";
const context = () => createRequestContext("development");
const targetGuard = {
  assertActive: (staffMemberId: Parameters<typeof requireActiveStaffMember>[1]) => requireActiveStaffMember(db, staffMemberId),
  prepareCommitGuard: (staffMemberId: Parameters<typeof prepareActiveStaffMemberCommitGuard>[1]) => prepareActiveStaffMemberCommitGuard(db, staffMemberId),
};

async function founderPrincipal(): Promise<AccessPrincipal> {
  const bootstrap = await ensureFounderBootstrap(db, context(), "password-only-founder@pino.invalid");
  return new AccessService(db).validatePrincipal({
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  });
}

async function seedPasswordUser(
  email: string,
  password: string,
  options: { staffStatus?: "active" | "inactive"; userStatus?: "active" | "suspended"; linked?: boolean } = {},
) {
  const userId = createCanonicalId<"access_user">();
  const linked = options.linked ?? true;
  const staffMemberId = linked ? createCanonicalId<"staff_member">() : null;
  const material = await prepareStaffPasswordMaterial(email, password, pepper);
  const statements: D1PreparedStatement[] = [];
  if (staffMemberId) {
    statements.push(db.prepare(`INSERT INTO workforce_staff_members(
      id,display_label,status,email,created_at,updated_at
    ) VALUES(?,?,?,?,?,?)`).bind(
      staffMemberId,
      email,
      options.staffStatus ?? "active",
      email,
      now,
      now,
    ));
  }
  statements.push(db.prepare(`INSERT INTO access_users(
    id,staff_member_id,status,created_at,updated_at
  ) VALUES(?,?,?,?,?)`).bind(userId, staffMemberId, options.userStatus ?? "active", now, now));
  statements.push(prepareNewStaffPasswordCredential(db, userId, material, now));
  await db.batch(statements);
  return { userId, staffMemberId, email, password };
}

async function operatorWithPermissions(founder: AccessPrincipal, email: string, permissionKeys: string[]) {
  const userId = createCanonicalId<"access_user">();
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)
    VALUES(?,NULL,'active',?,?)`).bind(userId, now, now).run();
  const access = new AccessService(db);
  const roleId = await access.createRole(context(), founder, {
    roleKey: `pwo-${crypto.randomUUID().slice(0, 8)}`,
    displayName: "Password reset operator",
    permissionKeys,
  });
  await access.assignRole(context(), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return access.validatePrincipal({
    userId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${userId}`,
    email,
  });
}

describe("PLT-ACCESS Staff password-only contract", () => {
  it("registers reset as independent BO GLOBAL mutation authority", () => {
    expect(getPermissionDefinition("access.staff_password.reset")).toMatchObject({
      key: "access.staff_password.reset",
      domain: "access",
      accessKind: "mutation",
      surfaceApplicability: "BO",
      allowedScopes: ["GLOBAL"],
    });
    expect(getPermissionDefinition("access.user.manage")?.key).toBe("access.user.manage");
  });

  it("rotates password, revokes sessions, forces change, and never persists the temporary secret", async () => {
    const founder = await founderPrincipal();
    const target = await seedPasswordUser("pwo-reset@pino.invalid", "original-password-for-pwo");
    const password = new StaffPasswordService(db, pepper, () => new Date(now));
    const first = await password.login(context(), { loginIdentifier: target.email, password: target.password });
    const second = await password.login(context(), { loginIdentifier: target.email, password: target.password });

    const reset = await new StaffPasswordAdminService(db, pepper, targetGuard, undefined, () => new Date(now))
      .reset(context(), founder, target.userId, "pwo-reset-1");
    expect(reset).toMatchObject({
      userId: target.userId,
      staffMemberId: target.staffMemberId,
      state: "PASSWORD_RESET_REQUIRED",
    });
    expect(reset.temporaryPassword).toBeTruthy();
    const temporaryPassword = reset.temporaryPassword!;

    await expect(password.resolve(first.token)).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID" });
    await expect(password.resolve(second.token)).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID" });
    await expect(password.login(context(), { loginIdentifier: target.email, password: target.password }))
      .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });

    const temporary = await password.login(context(), { loginIdentifier: target.email, password: temporaryPassword });
    expect(temporary.passwordChangeRequired).toBe(true);
    expect((await password.status(temporary.token)).passwordChangeRequired).toBe(true);
    await expect(password.resolve(temporary.token)).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_CHANGE_REQUIRED" });

    const changed = await password.changePassword(context(), temporary.token, "new-permanent-password-for-pwo");
    expect(changed.passwordChangeRequired).toBe(false);
    await expect(password.resolve(temporary.token)).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID" });
    await expect(password.login(context(), { loginIdentifier: target.email, password: temporaryPassword }))
      .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
    const fresh = await password.login(context(), { loginIdentifier: target.email, password: "new-permanent-password-for-pwo" });
    await expect(password.resolve(fresh.token)).resolves.toMatchObject({ userId: target.userId });

    const receipt = await db.prepare(`SELECT result_json FROM command_receipts
      WHERE command_scope='access.staff-password.reset' AND json_extract(result_json,'$.userId')=?`)
      .bind(target.userId).first<{ result_json: string }>();
    const audit = await db.prepare(`SELECT payload_json FROM audit_events
      WHERE action='ACCESS_STAFF_PASSWORD_RESET' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1`)
      .bind(target.userId).first<{ payload_json: string }>();
    expect(receipt?.result_json).not.toContain(temporaryPassword);
    expect(audit?.payload_json).not.toContain(temporaryPassword);

    const replay = await new StaffPasswordAdminService(db, pepper, targetGuard, undefined, () => new Date(now))
      .reset(context(), founder, target.userId, "pwo-reset-1");
    expect(replay.temporaryPassword).toBeUndefined();
    expect(replay.credentialVersion).toBe(reset.credentialVersion);
  });

  it("uses reset authority without access.user.manage and denies missing permission, self, Founder, and invalid targets", async () => {
    const founder = await founderPrincipal();
    const access = new AccessService(db);
    const ordinary = await seedPasswordUser("pwo-ordinary@pino.invalid", "ordinary-password-pwo");

    const noReset = await operatorWithPermissions(founder, "no-reset@pino.invalid", ["team.bo.access"]);
    const before = await db.prepare(`SELECT version,password_hash FROM access_staff_password_credentials WHERE user_id=?`)
      .bind(ordinary.userId).first<{ version: number; password_hash: string }>();
    await expect(new StaffPasswordAdminService(db, pepper, targetGuard).reset(context(), noReset, ordinary.userId, "deny-no-permission"))
      .rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    expect(await db.prepare(`SELECT version,password_hash FROM access_staff_password_credentials WHERE user_id=?`)
      .bind(ordinary.userId).first()).toEqual(before);

    const operator = await operatorWithPermissions(founder, "reset-only@pino.invalid", ["team.bo.access", "access.staff_password.reset"]);
    await expect(access.authorize(operator, "access.user.manage", {})).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
    const allowed = await new StaffPasswordAdminService(db, pepper, targetGuard).reset(context(), operator, ordinary.userId, "reset-without-user-manage");
    expect(allowed.temporaryPassword).toBeTruthy();

    await expect(new StaffPasswordAdminService(db, pepper, targetGuard).reset(context(), operator, operator.userId, "deny-self"))
      .rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });

    const founderTarget = await seedPasswordUser("pwo-founder-target@pino.invalid", "founder-target-password");
    const founderRole = await db.prepare(`SELECT id FROM access_roles WHERE role_key='founder' LIMIT 1`)
      .first<{ id: string }>();
    expect(founderRole?.id).toBeTruthy();
    await access.assignRole(context(), founder, {
      userId: founderTarget.userId,
      roleId: founderRole!.id as never,
      scopeType: "GLOBAL",
      scopeId: null,
    });
    await expect(new StaffPasswordAdminService(db, pepper, targetGuard).reset(context(), operator, founderTarget.userId, "deny-founder"))
      .rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });

    const inactiveStaff = await seedPasswordUser("pwo-inactive-staff@pino.invalid", "inactive-staff-password", { staffStatus: "inactive" });
    const suspendedUser = await seedPasswordUser("pwo-suspended-user@pino.invalid", "suspended-user-password", { userStatus: "suspended" });
    const unlinked = await seedPasswordUser("pwo-unlinked@pino.invalid", "unlinked-user-password", { linked: false });
    for (const [target, key] of [[inactiveStaff, "inactive"], [suspendedUser, "suspended"], [unlinked, "unlinked"]] as const) {
      await expect(new StaffPasswordAdminService(db, pepper, targetGuard).reset(context(), operator, target.userId, `deny-${key}`))
        .rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
    }
  });

  it("serving password auth neither creates nor authorizes legacy PIN sessions", async () => {
    const target = await seedPasswordUser("pwo-pin-denied@pino.invalid", "password-only-runtime-proof");
    const service = new StaffPasswordService(db, pepper, () => new Date(now));
    await service.login(context(), { loginIdentifier: target.email, password: target.password });
    const passwordSessions = await db.prepare(`SELECT authentication_method FROM access_staff_sessions WHERE user_id=?`)
      .bind(target.userId).all<{ authentication_method: string }>();
    expect(passwordSessions.results).toHaveLength(1);
    expect(passwordSessions.results[0]?.authentication_method).toBe("PASSWORD");

    const legacyToken = "legacy-pin-token-that-password-service-must-reject";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(legacyToken));
    const tokenHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    await db.prepare(`INSERT INTO access_staff_sessions(
      id,user_id,token_hash,authentication_method,issued_at,expires_at,last_used_at,revoked_at,revocation_reason,created_at,version
    ) VALUES(?,?,?,'PIN',?,'2026-10-28T06:30:00.000Z',?,NULL,NULL,?,1)`)
      .bind(createCanonicalId(), target.userId, tokenHash, now, now, now).run();

    await expect(service.resolve(legacyToken)).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID" });
  });

  it("fails closed when the reset-required session is revoked before password-change commit", async () => {
    const founder = await founderPrincipal();
    const target = await seedPasswordUser("pwo-change-race@pino.invalid", "original-change-race-password");
    const reset = await new StaffPasswordAdminService(db, pepper, targetGuard, undefined, () => new Date(now))
      .reset(context(), founder, target.userId, "pwo-change-race-reset");
    const normal = new StaffPasswordService(db, pepper, () => new Date(now));
    const temporary = await normal.login(context(), { loginIdentifier: target.email, password: reset.temporaryPassword! });

    let injected = false;
    const raceWriter = {
      commit: async (statements: D1PreparedStatement[]) => {
        if (!injected) {
          injected = true;
          await db.prepare(`UPDATE access_staff_sessions
            SET revoked_at=?,revocation_reason='Concurrent logout',version=version+1
            WHERE user_id=? AND revoked_at IS NULL`).bind(now, target.userId).run();
        }
        return db.batch(statements);
      },
    };
    const racing = new StaffPasswordService(db, pepper, () => new Date(now), raceWriter);
    await expect(racing.changePassword(context(), temporary.token, "should-not-survive-concurrent-revoke"))
      .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID" });

    const credential = await db.prepare(`SELECT version,password_change_required FROM access_staff_password_credentials WHERE user_id=?`)
      .bind(target.userId).first<{ version: number; password_change_required: number }>();
    expect(credential).toEqual({ version: reset.credentialVersion, password_change_required: 1 });
    const active = await db.prepare(`SELECT count(*) count FROM access_staff_sessions WHERE user_id=? AND revoked_at IS NULL`)
      .bind(target.userId).first<{ count: number }>();
    expect(Number(active?.count ?? 0)).toBe(0);
  });

  it("rechecks Founder and active User linkage inside the reset commit", async () => {
    const founder = await founderPrincipal();
    const access = new AccessService(db);
    const founderRole = await db.prepare(`SELECT id FROM access_roles WHERE role_key='founder' LIMIT 1`)
      .first<{ id: string }>();
    expect(founderRole?.id).toBeTruthy();
    const operator = await operatorWithPermissions(founder, "pwo-race-operator@pino.invalid", ["team.bo.access", "access.staff_password.reset"]);

    const founderRace = await seedPasswordUser("pwo-founder-race@pino.invalid", "founder-race-password");
    const founderBefore = await db.prepare(`SELECT version,password_hash FROM access_staff_password_credentials WHERE user_id=?`)
      .bind(founderRace.userId).first<{ version: number; password_hash: string }>();
    let founderInjected = false;
    const founderRaceWriter = {
      commit: async (statements: D1PreparedStatement[]) => {
        if (!founderInjected) {
          founderInjected = true;
          await access.assignRole(context(), founder, {
            userId: founderRace.userId,
            roleId: founderRole!.id as never,
            scopeType: "GLOBAL",
            scopeId: null,
            effectiveFrom: now,
          });
        }
        return db.batch(statements);
      },
    };
    const commitClock = () => new Date("2026-09-29T06:30:00.000Z");
    await expect(new StaffPasswordAdminService(db, pepper, targetGuard, founderRaceWriter, commitClock)
      .reset(context(), operator, founderRace.userId, "pwo-founder-race-reset"))
      .rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });
    expect(await db.prepare(`SELECT version,password_hash FROM access_staff_password_credentials WHERE user_id=?`)
      .bind(founderRace.userId).first()).toEqual(founderBefore);

    for (const mutation of ["suspend", "unlink"] as const) {
      const target = await seedPasswordUser(`pwo-${mutation}-race@pino.invalid`, `${mutation}-race-password`);
      const before = await db.prepare(`SELECT version,password_hash FROM access_staff_password_credentials WHERE user_id=?`)
        .bind(target.userId).first<{ version: number; password_hash: string }>();
      let injected = false;
      const writer = {
        commit: async (statements: D1PreparedStatement[]) => {
          if (!injected) {
            injected = true;
            if (mutation === "suspend") {
              await db.prepare(`UPDATE access_users SET status='suspended',updated_at=? WHERE id=?`).bind(now, target.userId).run();
            } else {
              await db.prepare(`UPDATE access_users SET staff_member_id=NULL,updated_at=? WHERE id=?`).bind(now, target.userId).run();
            }
          }
          return db.batch(statements);
        },
      };
      await expect(new StaffPasswordAdminService(db, pepper, targetGuard, writer, () => new Date(now))
        .reset(context(), operator, target.userId, `pwo-${mutation}-race-reset`))
        .rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
      expect(await db.prepare(`SELECT version,password_hash FROM access_staff_password_credentials WHERE user_id=?`)
        .bind(target.userId).first()).toEqual(before);
    }
  });
});
