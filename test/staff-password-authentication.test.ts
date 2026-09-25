import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import {
  prepareNewStaffPasswordCredential,
  prepareStaffPasswordMaterial,
  StaffPasswordService,
} from "../src/modules/access-control/application/staff-password-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const pepper = "test-password-pepper-that-is-at-least-thirty-two-characters";
const at = "2026-09-03T10:00:00.000Z";
const context = createRequestContext("development");

async function seedUser(email: string, password: string, withStaff = true) {
  const userId = createCanonicalId<"access_user">();
  const staffMemberId = withStaff ? createCanonicalId<"staff_member">() : null;
  const material = await prepareStaffPasswordMaterial(email, password, pepper);
  const statements: D1PreparedStatement[] = [];
  if (staffMemberId) {
    statements.push(db.prepare(`INSERT INTO workforce_staff_members(
      id,display_label,status,email,created_at,updated_at
    ) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, email, email, at, at));
  }
  statements.push(db.prepare(`INSERT INTO access_users(
    id,staff_member_id,status,created_at,updated_at
  ) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at));
  statements.push(prepareNewStaffPasswordCredential(db, userId, material, at));
  await db.batch(statements);
  return { userId, staffMemberId, material };
}

describe("staff local password authentication", () => {
  it("hashes a registration password, logs in, resolves and revokes an opaque session", async () => {
    const password = "correct horse battery staple";
    const seeded = await seedUser("Local.Staff@PINO.INVALID", password);
    expect(seeded.material.passwordHash).not.toContain(password);
    expect(seeded.material.passwordSalt).not.toContain(password);

    const service = new StaffPasswordService(db, pepper, () => new Date(at));
    const login = await service.login(context, {
      loginIdentifier: "LOCAL.STAFF@pino.invalid",
      password,
    });
    expect(login.token).not.toContain(password);
    expect(login.expiresAt).toBe("2026-10-03T10:00:00.000Z");
    expect(login.principal).toMatchObject({
      userId: seeded.userId,
      staffMemberId: seeded.staffMemberId,
      externalProvider: "local_password",
      email: "local.staff@pino.invalid",
    });
    expect(await service.resolve(login.token)).toMatchObject({ userId: seeded.userId });
    await service.revoke(login.token);
    await expect(service.resolve(login.token)).rejects.toMatchObject({
      code: "ACCESS_STAFF_PASSWORD_SESSION_INVALID",
    });
  });

    it("allows concurrent valid session resolves without false invalidation", async () => {
    const seeded = await seedUser("parallel.session@pino.invalid", "parallel-session-password");
    const service = new StaffPasswordService(db, pepper, () => new Date(at));
    const login = await service.login(context, {
      loginIdentifier: "parallel.session@pino.invalid",
      password: "parallel-session-password",
    });

    const principals = await Promise.all(Array.from({ length: 12 }, () => service.resolve(login.token)));
    expect(principals).toHaveLength(12);
    expect(principals.every((principal) => principal.userId === seeded.userId)).toBe(true);
  });
it("lets an active Cloudflare-bound Staff establish local password before cutover", async () => {
    const email = "transition.staff@pino.invalid";
    const staffMemberId = createCanonicalId<"staff_member">();
    const userId = createCanonicalId<"access_user">();
    const identityId = createCanonicalId();
    await db.batch([
      db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffMemberId, email, email, at, at),
      db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId, staffMemberId, at, at),
      db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) VALUES(?,?,'cloudflare_access',NULL,?,?,NULL)`).bind(identityId, userId, email, at),
    ]);

    const principal = await new AccessService(db).resolvePrincipal({
      provider: "cloudflare_access",
      subject: "cf-transition-subject",
      email: "Transition.Staff@PINO.INVALID",
      issuer: "https://pino.cloudflareaccess.com",
      audience: ["team"],
      expiresAt: 2_000_000_000,
    }, at);
    expect(principal).toMatchObject({ userId, staffMemberId, externalProvider: "cloudflare_access", email });
    expect(await db.prepare(`SELECT provider_subject FROM access_user_external_identities WHERE id=?`).bind(identityId).first<{provider_subject:string|null}>()).toMatchObject({ provider_subject: "cf-transition-subject" });

    const service = new StaffPasswordService(db, pepper, () => new Date(at));
    const password = "transition-password-is-long-enough";
    await expect(service.establishFromExternalIdentity(context, principal, password, { staffMemberId, active: false })).rejects.toMatchObject({ code: "ACCESS_SURFACE_DENIED" });
    await expect(service.establishFromExternalIdentity(context, principal, password, { staffMemberId: createCanonicalId<"staff_member">(), active: true })).rejects.toMatchObject({ code: "ACCESS_SURFACE_DENIED" });
    await expect(service.establishFromExternalIdentity(context, principal, password, { staffMemberId, active: true })).resolves.toEqual({ state: "CREATED", loginIdentifier: email });
    await expect(service.establishFromExternalIdentity(context, principal, password, { staffMemberId, active: true })).resolves.toEqual({ state: "ALREADY_CONFIGURED", loginIdentifier: email });
    await expect(service.login(context, { loginIdentifier: email, password })).resolves.toMatchObject({
      principal: { userId, staffMemberId, externalProvider: "local_password", email },
    });
    expect(Number((await db.prepare(`SELECT count(*) count FROM audit_events WHERE action='ACCESS_STAFF_PASSWORD_TRANSITION_CONFIGURED' AND subject_id=?`).bind(userId).first<{count:number}>())?.count ?? 0)).toBe(1);
  });

  it("supports a BO-only canonical User without inventing a StaffMember", async () => {
    const seeded = await seedUser("bo-only@pino.invalid", "a-long-bo-only-password", false);
    const login = await new StaffPasswordService(db, pepper, () => new Date(at)).login(context, {
      loginIdentifier: "bo-only@pino.invalid",
      password: "a-long-bo-only-password",
    });
    expect(login.principal).toMatchObject({ userId: seeded.userId, staffMemberId: null });
  });

  it("locks a known credential after five failed attempts without exposing password truth", async () => {
    await seedUser("locked@pino.invalid", "correct-password-for-lock-test");
    const service = new StaffPasswordService(db, pepper, () => new Date(at));
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(service.login(context, {
        loginIdentifier: "locked@pino.invalid",
        password: "wrong-password",
      })).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
    }
    await expect(service.login(context, {
      loginIdentifier: "locked@pino.invalid",
      password: "correct-password-for-lock-test",
    })).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_LOCKED" });
  });

  it("uses one generic credential error for unknown accounts and inactive Users", async () => {
    const inactive = await seedUser("inactive@pino.invalid", "inactive-user-password");
    await db.prepare(`UPDATE access_users SET status='suspended',updated_at=? WHERE id=?`).bind(at, inactive.userId).run();
    const service = new StaffPasswordService(db, pepper, () => new Date(at));
    await expect(service.login(context, {
      loginIdentifier: "nobody@pino.invalid",
      password: "some-long-password",
    })).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
    await expect(service.login(context, {
      loginIdentifier: "inactive@pino.invalid",
      password: "inactive-user-password",
    })).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
  });

  it("uses the Workers-supported PBKDF2 iteration count for new password material", async () => {
    const material = await prepareStaffPasswordMaterial("iterations@pino.invalid", "workers-compatible-password", pepper);
    expect(material.iterations).toBe(100_000);
  });

  it("fails closed for a preserved 210000-iteration credential without invoking unsupported PBKDF2", async () => {
    const email = "legacy-iterations@pino.invalid";
    const password = "legacy-password-is-long-enough";
    const seeded = await seedUser(email, password);
    await db.prepare(`UPDATE access_staff_password_credentials SET iterations=210000 WHERE user_id=?`).bind(seeded.userId).run();

    const deriveBits = vi.spyOn(crypto.subtle, "deriveBits");
    try {
      const service = new StaffPasswordService(db, pepper, () => new Date(at));
      await expect(service.login(context, { loginIdentifier: email, password }))
        .rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });
      await expect(service.verifyCurrentPassword(context, {
        userId: seeded.userId,
        staffMemberId: seeded.staffMemberId,
        externalProvider: "local_password",
        externalSubject: `local-password:${seeded.userId}`,
        email,
      }, password)).rejects.toMatchObject({ code: "ACCESS_STAFF_PASSWORD_INVALID_CREDENTIALS" });

      const iterations = deriveBits.mock.calls.map(([algorithm]) => (algorithm as Pbkdf2Params).iterations);
      expect(iterations).toEqual([100_000, 100_000]);
    } finally {
      deriveBits.mockRestore();
    }
  });

  it("rejects short registration passwords before persistence", async () => {
    await expect(prepareStaffPasswordMaterial("short@pino.invalid", "short", pepper))
      .rejects.toMatchObject({ code: "PLATFORM_INVALID_INPUT" });
  });
});
