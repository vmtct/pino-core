import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StaffPasswordRecoveryService } from "../src/modules/access-control/application/staff-password-recovery-service";
import {
  prepareNewStaffPasswordCredential,
  prepareStaffPasswordMaterial,
  StaffPasswordService,
} from "../src/modules/access-control/application/staff-password-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { prepareActiveStaffMemberCommitGuard, requireActiveStaffMember } from "../src/modules/workforce/application/staff-record-creation";

const db = env.DB;
const pepper = "forgot-password-test-pepper-that-is-at-least-thirty-two-characters";
const now = "2026-09-29T02:30:00.000Z";
const context = () => createRequestContext("development");
const targetGuard = {
  assertActive: (staffMemberId: Parameters<typeof requireActiveStaffMember>[1], email?: string) => requireActiveStaffMember(db, staffMemberId, email),
  prepareCommitGuard: (staffMemberId: Parameters<typeof prepareActiveStaffMemberCommitGuard>[1], email?: string) => prepareActiveStaffMemberCommitGuard(db, staffMemberId, email),
};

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
      staffMemberId, email, options.staffStatus ?? "active", email, now, now,
    ));
  }
  statements.push(
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at)
      VALUES(?,?,?,?,?)`).bind(userId, staffMemberId, options.userStatus ?? "active", now, now),
    prepareNewStaffPasswordCredential(db, userId, material, now),
  );
  await db.batch(statements);
  return { userId, staffMemberId, email, password };
}

describe("PLT-ACCESS Staff forgot-password recovery", () => {
  it("issues only for active linked Staff and persists only token hash", async () => {
    const target = await seedPasswordUser("sfp-issued@pino.invalid", "sfp-original-password");
    const recovery = new StaffPasswordRecoveryService(db, pepper, targetGuard, () => new Date(now));
    const issued = await recovery.request(context(), target.email.toUpperCase());
    expect(issued.delivery?.email).toBe(target.email);
    expect(issued.delivery?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.delivery?.expiresAt).toBe("2026-09-29T03:00:00.000Z");

    const row = await db.prepare(`SELECT token_hash,credential_version,issued_at,expires_at
      FROM access_staff_password_reset_challenges WHERE user_id=?`)
      .bind(target.userId).first<{ token_hash:string; credential_version:number; issued_at:string; expires_at:string }>();
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.token_hash).not.toBe(issued.delivery?.token);
    expect(row?.credential_version).toBe(1);
    expect(row?.issued_at).toBe(now);
    expect(row?.expires_at).toBe(issued.delivery?.expiresAt);

    const audit = await db.prepare(`SELECT payload_json FROM audit_events
      WHERE action='ACCESS_STAFF_PASSWORD_RESET_REQUESTED' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1`)
      .bind(target.userId).first<{ payload_json:string }>();
    expect(audit?.payload_json).not.toContain(issued.delivery!.token);
    expect(audit?.payload_json).not.toContain(target.email);
  });
  it("silently no-ops for unknown, inactive, suspended, unlinked, and cooldown requests", async () => {
    const recovery = new StaffPasswordRecoveryService(db, pepper, targetGuard, () => new Date(now));
    await expect(recovery.request(context(), "missing@pino.invalid")).resolves.toEqual({ delivery: null });

    const inactive = await seedPasswordUser("sfp-inactive@pino.invalid", "inactive-password", { staffStatus: "inactive" });
    const suspended = await seedPasswordUser("sfp-suspended@pino.invalid", "suspended-password", { userStatus: "suspended" });
    const unlinked = await seedPasswordUser("sfp-unlinked@pino.invalid", "unlinked-password", { linked: false });
    for (const target of [inactive, suspended, unlinked]) {
      await expect(recovery.request(context(), target.email)).resolves.toEqual({ delivery: null });
      expect(await db.prepare(`SELECT count(*) count FROM access_staff_password_reset_challenges WHERE user_id=?`)
        .bind(target.userId).first<{ count:number }>()).toEqual({ count: 0 });
    }

    const eligible = await seedPasswordUser("sfp-cooldown@pino.invalid", "cooldown-password");
    const first = await recovery.request(context(), eligible.email);
    expect(first.delivery?.token).toBeTruthy();
    await expect(recovery.request(context(), eligible.email)).resolves.toEqual({ delivery: null });
    expect(await db.prepare(`SELECT count(*) count FROM access_staff_password_reset_challenges
      WHERE user_id=? AND consumed_at IS NULL AND revoked_at IS NULL`).bind(eligible.userId).first<{ count:number }>())
      .toEqual({ count: 1 });
  });
  it("rotates password atomically, clears lockout, revokes sessions, consumes once, and rejects old password", async () => {
    const target = await seedPasswordUser("sfp-reset@pino.invalid", "original-reset-password");
    const password = new StaffPasswordService(db, pepper, () => new Date(now));
    const liveSession = await password.login(context(), { loginIdentifier: target.email, password: target.password });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(password.login(context(), { loginIdentifier: target.email, password: "wrong-password-value" }))
        .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
    }

    const recovery = new StaffPasswordRecoveryService(db, pepper, targetGuard, () => new Date(now));
    const issued = await recovery.request(context(), target.email);
    expect(issued.delivery?.token).toBeTruthy();
    const token = issued.delivery!.token;
    await expect(recovery.reset(context(), token, "new-reset-password-value"))
      .resolves.toMatchObject({ userId: target.userId, email: target.email });

    const credential = await db.prepare(`SELECT failed_attempt_count,locked_until,password_change_required,version
      FROM access_staff_password_credentials WHERE user_id=?`).bind(target.userId)
      .first<{ failed_attempt_count:number; locked_until:string|null; password_change_required:number; version:number }>();
    expect(credential).toMatchObject({ failed_attempt_count: 0, locked_until: null, password_change_required: 0, version: 7 });
    const challenge = await db.prepare(`SELECT consumed_at,revoked_at FROM access_staff_password_reset_challenges
      WHERE user_id=?`).bind(target.userId).first<{ consumed_at:string|null; revoked_at:string|null }>();
    expect(challenge?.consumed_at).toBe(now);
    expect(challenge?.revoked_at).toBeNull();

    await expect(password.resolve(liveSession.token)).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID" });
    await expect(password.login(context(), { loginIdentifier: target.email, password: target.password }))
      .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
    await expect(password.login(context(), { loginIdentifier: target.email, password: "new-reset-password-value" }))
      .resolves.toMatchObject({ principal: { userId: target.userId } });
    await expect(recovery.reset(context(), token, "another-reset-password"))
      .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
  });
  it("rejects expired, cancelled, stale-credential, and same-password challenges without credential rotation", async () => {
    const expiredTarget = await seedPasswordUser("sfp-expired@pino.invalid", "expired-original-password");
    const issuer = new StaffPasswordRecoveryService(db, pepper, targetGuard, () => new Date(now));
    const expired = await issuer.request(context(), expiredTarget.email);
    const future = new StaffPasswordRecoveryService(db, pepper, targetGuard, () => new Date("2026-09-29T03:00:01.000Z"));
    await expect(future.reset(context(), expired.delivery!.token, "expired-new-password"))
      .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });

    const cancelledTarget = await seedPasswordUser("sfp-cancelled@pino.invalid", "cancel-original-password");
    const cancelled = await issuer.request(context(), cancelledTarget.email);
    await expect(issuer.cancelDelivery(context(), cancelled.delivery!.token)).resolves.toEqual({ revoked: true });
    await expect(issuer.reset(context(), cancelled.delivery!.token, "cancel-new-password"))
      .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });

    const staleTarget = await seedPasswordUser("sfp-stale@pino.invalid", "stale-original-password");
    const stale = await issuer.request(context(), staleTarget.email);
    await db.prepare(`UPDATE access_staff_password_credentials SET updated_at=?,version=version+1 WHERE user_id=?`)
      .bind("2026-09-29T02:31:00.000Z", staleTarget.userId).run();
    await expect(issuer.reset(context(), stale.delivery!.token, "stale-new-password"))
      .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });

    const sameTarget = await seedPasswordUser("sfp-same@pino.invalid", "same-original-password");
    const same = await issuer.request(context(), sameTarget.email);
    await expect(issuer.reset(context(), same.delivery!.token, sameTarget.password))
      .rejects.toMatchObject({ code: "PLATFORM_INVALID_INPUT" });
    expect(await db.prepare(`SELECT version FROM access_staff_password_credentials WHERE user_id=?`)
      .bind(sameTarget.userId).first<{version:number}>()).toEqual({ version: 1 });
  });
});

it("Staging requires a matching Staff email at issuance and redemption", async () => {
  const target = await seedPasswordUser("match-reset@pino.invalid", "sfp-original-password");
  const recovery = new StaffPasswordRecoveryService(db, pepper, targetGuard, () => new Date(now));
  const ctx = () => createRequestContext("staging");
  const request = () => recovery.request(ctx(), target.email);
  const change = (id: string | null, email: string) =>
    db.prepare("UPDATE workforce_staff_members SET email=? WHERE id=?").bind(email, id).run();
  await change(target.staffMemberId, "changed@pino.invalid");
  expect((await request()).delivery).toBeNull();
  await change(target.staffMemberId, target.email);
  // The unique Staff email index rejects case-only duplicates before recovery.
  const delivery = (await request()).delivery!;
  expect(delivery.stagingAccessVerified).toBe(true);
  expect(delivery.email).toBe(target.email);
  await change(target.staffMemberId, "changed@pino.invalid");
  await expect(recovery.reset(ctx(), delivery.token, "new-reset-password-value"))
    .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
});

it("Staging accepts a matching Staff reset link only once", async () => {
  const target = await seedPasswordUser("once-reset@pino.invalid", "sfp-original-password");
  const recovery = new StaffPasswordRecoveryService(db, pepper, targetGuard, () => new Date(now));
  const ctx = () => createRequestContext("staging");
  const { delivery } = await recovery.request(ctx(), target.email);
  await expect(recovery.reset(ctx(), delivery!.token, "new-reset-password-value"))
    .resolves.toMatchObject({ userId: target.userId });
  await expect(recovery.reset(ctx(), delivery!.token, "another-reset-password"))
    .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
});

it("M6.3 recovers a migrated Staff identity once without importing its prior credential", async () => {
  const target = await seedPasswordUser("migration-reset@pino.invalid", crypto.randomUUID());
  await db.prepare("UPDATE access_staff_password_credentials SET password_change_required=1 WHERE user_id=?")
    .bind(target.userId).run();
  const ctx = () => createRequestContext("staging");
  const recovery = new StaffPasswordRecoveryService(db, pepper, targetGuard, () => new Date(now));
  const service = new StaffPasswordService(db, pepper, () => new Date(now));
  const loginIdentifier = target.email;
  await expect(service.login(ctx(), { loginIdentifier, password: "prior-staging-password" }))
    .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
  const { delivery } = await recovery.request(ctx(), loginIdentifier);
  expect(delivery).toMatchObject({ email: loginIdentifier, stagingAccessVerified: true });
  const password = "migrated-reset-password";
  await expect(recovery.reset(ctx(), delivery!.token, password))
    .resolves.toMatchObject({ userId: target.userId });
  await expect(recovery.reset(ctx(), delivery!.token, "replay-reset-password"))
    .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
  await expect(service.login(ctx(), { loginIdentifier, password }))
    .resolves.toMatchObject({ principal: { userId: target.userId }, passwordChangeRequired: false });
});
