import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { StaffOnboardingService, type StaffOnboardingCommand, type StaffOnboardingResult } from "../src/app/staff-onboarding-service";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { deriveBootstrapStaffPin, StaffPinService } from "../src/modules/access-control/application/staff-pin-service";
import type { AccessPrincipal, VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";

const db = env.DB;
const TEST_STAFF_PIN_PEPPER = "test-staff-pin-pepper-that-is-at-least-thirty-two-characters";
let access: AccessService;
let founder: AccessPrincipal;
let founderIdentity: VerifiedAccessIdentity;
let staffRoleId: ReturnType<typeof createCanonicalId<"access_role">>;
let secondRoleId: ReturnType<typeof createCanonicalId<"access_role">>;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, context(), "onboarding-founder@pino.invalid");
  access = new AccessService(db);
  founderIdentity = identity("onboarding-founder-subject", bootstrap.normalizedEmail);
  founder = await access.resolvePrincipal(founderIdentity);
  staffRoleId = await access.createRole(context(), founder, { roleKey: `onboard-staff-${suffix()}`, displayName: "Onboarded Staff", permissionKeys: ["workforce.availability.submit"] });
  secondRoleId = await access.createRole(context(), founder, { roleKey: `onboard-bo-${suffix()}`, displayName: "Onboarded BO", permissionKeys: ["team.bo.access"] });
});

describe("Founder-approved Workforce Staff Onboarding v1", () => {
  it("creates a StaffMember-only record with no Access graph", async () => {
    const before = await graphCounts();
    const result = await execute({ commandType: "ONBOARD_STAFF_RECORD_ONLY", idempotencyKey: key(), staff: { displayLabel: "Staff Only", department: "Music" } });
    const after = await graphCounts();
    expect(result).toMatchObject({ commandType: "ONBOARD_STAFF_RECORD_ONLY", assignmentIds: [], accessState: "NOT_PROVISIONED" });
    expect(after.staff).toBe(before.staff + 1);
    expect(after.users).toBe(before.users);
    expect(after.identities).toBe(before.identities);
    expect(after.assignments).toBe(before.assignments);
    expect(await auditCount("WORKFORCE_STAFF_CREATED", result.staffMemberId)).toBe(1);
    expect(await auditCount("WORKFORCE_STAFF_ONBOARDED", result.staffMemberId)).toBe(1);
  });

  it("atomically onboards Staff plus one explicit role and preserves first-login binding", async () => {
    const email = uniqueEmail("one-role");
    const result = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    expect(result.assignmentIds).toHaveLength(1);
    expect(result.accessState).toBe("PROVISIONED_AWAITING_LOGIN");
    const row = await db.prepare(`SELECT u.staff_member_id staffMemberId,i.provider_subject subject,i.normalized_email email FROM access_users u JOIN access_user_external_identities i ON i.user_id=u.id WHERE u.id=?`).bind(result.userId).first<{ staffMemberId: string; subject: string | null; email: string }>();
    expect(row).toEqual({ staffMemberId: result.staffMemberId, subject: null, email });
    const resolved = await access.resolvePrincipal(identity(`first-login-${suffix()}`, email));
    expect(resolved.userId).toBe(result.userId);
    expect(resolved.staffMemberId).toBe(result.staffMemberId);
  });

  it("issues a temporary PIN and forces Cloudflare-authenticated rotation before Staff PIN login", async () => {
    const email = uniqueEmail("bootstrap-pin");
    const command = withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]);
    const result = await new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER).execute(context(), founder, command);
    expect(result.initialPin).toMatch(/^\d{6}$/);
    expect(result.staffPinState).toBe("ROTATION_REQUIRED");
    const credential = await db.prepare(`SELECT login_identifier loginIdentifier,credential_state credentialState FROM access_staff_pin_credentials WHERE user_id=?`)
      .bind(result.userId).first<{ loginIdentifier: string; credentialState: string }>();
    expect(credential).toEqual({ loginIdentifier: email, credentialState: "ROTATION_REQUIRED" });

    const pins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    await expect(pins.login(context(), { loginIdentifier: email, pin: result.initialPin! })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_ROTATION_REQUIRED" });

    const cloudflarePrincipal = await access.resolvePrincipal(identity(`first-login-${suffix()}`, email));
    expect(await pins.status(cloudflarePrincipal)).toMatchObject({ state: "ROTATION_REQUIRED", userId: result.userId, staffMemberId: result.staffMemberId });
    await expect(access.authorizeSurface(cloudflarePrincipal, "TOS", {})).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_ROTATION_REQUIRED" });

    const officialPin = result.initialPin === "135790" ? "246810" : "135790";
    expect(await pins.rotateOwn(context(), cloudflarePrincipal, { currentPin: result.initialPin!, pin: officialPin })).toMatchObject({ state: "ACTIVE", userId: result.userId });
    await expect(pins.login(context(), { loginIdentifier: email, pin: result.initialPin! })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_INVALID_CREDENTIALS" });
    const login = await pins.login(context(), { loginIdentifier: email, pin: officialPin });
    expect(login.principal).toMatchObject({ userId: result.userId, staffMemberId: result.staffMemberId, externalProvider: "staff_pin" });
  });

  it("lets an authorized BO administrator reset a Staff PIN without choosing it", async () => {
    const email = uniqueEmail("pin-reset");
    const onboard = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const pins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    const cloudflarePrincipal = await access.resolvePrincipal(identity(`pin-reset-login-${suffix()}`, email));
    const officialPin = onboard.initialPin === "135790" ? "246810" : "135790";
    await pins.rotateOwn(context(), cloudflarePrincipal, { currentPin: onboard.initialPin!, pin: officialPin });
    const oldSession = await pins.login(context(), { loginIdentifier: email, pin: officialPin });
    const manager = await createAdminActor(createCanonicalId<"center">());
    const resetService = new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER);
    const command: StaffOnboardingCommand = { commandType: "RESET_STAFF_PIN", idempotencyKey: key(), userId: onboard.userId! };
    const reset = await resetService.execute(manager.context, manager.principal, command);
    expect(reset).toMatchObject({ commandType: "RESET_STAFF_PIN", staffMemberId: onboard.staffMemberId, userId: onboard.userId, assignmentIds: [], accessState: "PIN_RESET_REQUIRED", staffPinState: "ROTATION_REQUIRED" });
    expect(reset.initialPin).toMatch(/^\d{6}$/);
    expect(reset.initialPin).not.toBe(officialPin);
    await expect(pins.login(context(), { loginIdentifier: email, pin: officialPin })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_INVALID_CREDENTIALS" });
    await expect(pins.resolve(oldSession.token)).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_SESSION_INVALID" });
    await expect(pins.login(context(), { loginIdentifier: email, pin: reset.initialPin! })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_ROTATION_REQUIRED" });
    const replay = await resetService.execute(manager.context, manager.principal, command);
    expect(replay).not.toHaveProperty("initialPin");
    expect(replay.staffPinState).toBe("ROTATION_REQUIRED");
    expect(await auditCount("ACCESS_STAFF_PIN_RESET", onboard.userId!)).toBe(1);
    expect(await auditCount("WORKFORCE_STAFF_PIN_RESET", onboard.staffMemberId)).toBe(1);
    const nextOfficialPin = reset.initialPin === "864209" ? "975310" : "864209";
    await pins.rotateOwn(context(), cloudflarePrincipal, { currentPin: reset.initialPin!, pin: nextOfficialPin });
    await expect(pins.login(context(), { loginIdentifier: email, pin: reset.initialPin! })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_INVALID_CREDENTIALS" });
    expect((await pins.login(context(), { loginIdentifier: email, pin: nextOfficialPin })).principal.userId).toBe(onboard.userId);
    expect((await resetService.execute(manager.context, manager.principal, command)).staffPinState).toBe("ACTIVE");
  });

  it("rejects Manager reset for an effective Founder target", async () => {
    const onboard = await execute(withAccess(key(), uniqueEmail("pin-reset-founder"), [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const founderRole = await db.prepare(`SELECT id FROM access_roles WHERE role_key='founder'`).first<{ id: string }>();
    await access.assignRole(context(), founder, { userId: onboard.userId!, roleId: parseCanonicalId<"access_role">(founderRole!.id), scopeType: "GLOBAL", scopeId: null });
    const manager = await createAdminActor(createCanonicalId<"center">());
    const command: StaffOnboardingCommand = { commandType: "RESET_STAFF_PIN", idempotencyKey: key(), userId: onboard.userId! };
    await expect(new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER).execute(manager.context, manager.principal, command)).rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });
  });

  it("discloses a reset PIN once under same-key concurrency", async () => {
    const email = uniqueEmail("pin-reset-race");
    const onboard = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const principal = await access.resolvePrincipal(identity(`pin-reset-race-${suffix()}`, email));
    const pins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    const officialPin = onboard.initialPin === "112233" ? "445566" : "112233";
    await pins.rotateOwn(context(), principal, { currentPin: onboard.initialPin!, pin: officialPin });
    const command: StaffOnboardingCommand = { commandType: "RESET_STAFF_PIN", idempotencyKey: key(), userId: onboard.userId! };
    const settled = await Promise.all([execute(command), execute(command)]);
    const canonical = settled.map((result) => { const copy = { ...result }; delete copy.initialPin; return copy; });
    expect(canonical[0]).toEqual(canonical[1]);
    expect(settled.filter((result) => /^\d{6}$/.test(result.initialPin ?? ""))).toHaveLength(1);
    expect(await auditCount("ACCESS_STAFF_PIN_RESET", onboard.userId!)).toBe(1);
    expect(await auditCount("WORKFORCE_STAFF_PIN_RESET", onboard.staffMemberId)).toBe(1);
  });

  it("conflicts same reset idempotency key across different targets", async () => {
    const firstEmail = uniqueEmail("pin-reset-key-a"), secondEmail = uniqueEmail("pin-reset-key-b");
    const first = await execute(withAccess(key(), firstEmail, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const second = await execute(withAccess(key(), secondEmail, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const pins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    const firstPrincipal = await access.resolvePrincipal(identity(`pin-key-a-${suffix()}`, firstEmail));
    const secondPrincipal = await access.resolvePrincipal(identity(`pin-key-b-${suffix()}`, secondEmail));
    await pins.rotateOwn(context(), firstPrincipal, { currentPin: first.initialPin!, pin: "153642" });
    await pins.rotateOwn(context(), secondPrincipal, { currentPin: second.initialPin!, pin: "264753" });
    await pins.rotateOwn(context(), secondPrincipal, { currentPin: "264753", pin: "375864" });
    const manager = await createAdminActor(createCanonicalId<"center">());
    const service = new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER);
    const sharedKey = key();
    const commands: StaffOnboardingCommand[] = [
      { commandType: "RESET_STAFF_PIN", idempotencyKey: sharedKey, userId: first.userId! },
      { commandType: "RESET_STAFF_PIN", idempotencyKey: sharedKey, userId: second.userId! },
    ];
    const settled = await Promise.allSettled(commands.map((command) => service.execute(manager.context, manager.principal, command)));
    expect(settled.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    const rejected = settled.find((item): item is PromiseRejectedResult => item.status === "rejected");
    expect(rejected?.reason).toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_IDEMPOTENCY_CONFLICT" });
    expect((await auditCount("ACCESS_STAFF_PIN_RESET", first.userId!)) + (await auditCount("ACCESS_STAFF_PIN_RESET", second.userId!))).toBe(1);
  });

  it("aborts reset when Founder authority appears after preflight", async () => {
    const email = uniqueEmail("pin-reset-founder-race");
    const onboard = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const principal = await access.resolvePrincipal(identity(`founder-race-${suffix()}`, email));
    const pins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    const officialPin = onboard.initialPin === "486201" ? "597312" : "486201";
    await pins.rotateOwn(context(), principal, { currentPin: onboard.initialPin!, pin: officialPin });
    const founderRole = await db.prepare(`SELECT id FROM access_roles WHERE role_key='founder'`).first<{ id: string }>();
    const manager = await createAdminActor(createCanonicalId<"center">());
    let injected = false;
    const writer: AtomicWriter = { commit: async (statements) => {
      if (!injected) {
        injected = true;
        await access.assignRole(context(), founder, { userId: onboard.userId!, roleId: parseCanonicalId<"access_role">(founderRole!.id), scopeType: "GLOBAL", scopeId: null });
      }
      return db.batch(statements);
    } };
    const command: StaffOnboardingCommand = { commandType: "RESET_STAFF_PIN", idempotencyKey: key(), userId: onboard.userId! };
    await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(manager.context, manager.principal, command)).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    await expect(pins.login(context(), { loginIdentifier: email, pin: officialPin })).resolves.toBeDefined();
    expect(await auditCount("ACCESS_STAFF_PIN_RESET", onboard.userId!)).toBe(0);
  });

  it("guarantees a reset temporary PIN differs from the current PIN", async () => {
    const email = uniqueEmail("pin-reset-distinct");
    const onboard = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const principal = await access.resolvePrincipal(identity(`distinct-${suffix()}`, email));
    const pins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    let resetKey = key();
    let collidingPin = await deriveBootstrapStaffPin(onboard.userId!, resetKey, TEST_STAFF_PIN_PEPPER);
    while (collidingPin === onboard.initialPin) {
      resetKey = key();
      collidingPin = await deriveBootstrapStaffPin(onboard.userId!, resetKey, TEST_STAFF_PIN_PEPPER);
    }
    await pins.rotateOwn(context(), principal, { currentPin: onboard.initialPin!, pin: collidingPin });
    const manager = await createAdminActor(createCanonicalId<"center">());
    const reset = await new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER).execute(manager.context, manager.principal, { commandType: "RESET_STAFF_PIN", idempotencyKey: resetKey, userId: onboard.userId! });
    expect(reset.initialPin).toMatch(/^\d{6}$/);
    expect(reset.initialPin).not.toBe(collidingPin);
    await expect(pins.login(context(), { loginIdentifier: email, pin: collidingPin })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_INVALID_CREDENTIALS" });
    await expect(pins.login(context(), { loginIdentifier: email, pin: reset.initialPin! })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_ROTATION_REQUIRED" });
  });
  it("aborts reset when the Access target graph changes after preflight", async () => {
    const email = uniqueEmail("pin-reset-target-race");
    const onboard = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const principal = await access.resolvePrincipal(identity(`target-race-${suffix()}`, email));
    const pins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    const officialPin = onboard.initialPin === "918273" ? "827364" : "918273";
    await pins.rotateOwn(context(), principal, { currentPin: onboard.initialPin!, pin: officialPin });
    const manager = await createAdminActor(createCanonicalId<"center">());
    const before = await db.prepare(`SELECT version FROM access_staff_pin_credentials WHERE user_id=?`).bind(onboard.userId!).first<{ version: number }>();

    let injected = false;
    const suspensionWriter: AtomicWriter = { commit: async (statements) => {
      if (!injected) {
        injected = true;
        await db.prepare(`UPDATE access_users SET status='suspended' WHERE id=?`).bind(onboard.userId!).run();
      }
      return db.batch(statements);
    } };
    await expect(new StaffOnboardingService(db, suspensionWriter, TEST_STAFF_PIN_PEPPER).execute(manager.context, manager.principal, { commandType: "RESET_STAFF_PIN", idempotencyKey: key(), userId: onboard.userId! })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect((await db.prepare(`SELECT version FROM access_staff_pin_credentials WHERE user_id=?`).bind(onboard.userId!).first<{ version: number }>())?.version).toBe(before?.version);
    await db.prepare(`UPDATE access_users SET status='active' WHERE id=?`).bind(onboard.userId!).run();
    const changedEmail = uniqueEmail("pin-reset-target-mutated");
    injected = false;
    const identityWriter: AtomicWriter = { commit: async (statements) => {
      if (!injected) {
        injected = true;
        await db.prepare(`UPDATE access_user_external_identities SET normalized_email=? WHERE id=?`).bind(changedEmail, onboard.externalIdentityId!).run();
      }
      return db.batch(statements);
    } };
    await expect(new StaffOnboardingService(db, identityWriter, TEST_STAFF_PIN_PEPPER).execute(manager.context, manager.principal, { commandType: "RESET_STAFF_PIN", idempotencyKey: key(), userId: onboard.userId! })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect((await db.prepare(`SELECT version FROM access_staff_pin_credentials WHERE user_id=?`).bind(onboard.userId!).first<{ version: number }>())?.version).toBe(before?.version);
    await db.prepare(`UPDATE access_user_external_identities SET normalized_email=? WHERE id=?`).bind(email, onboard.externalIdentityId!).run();
    await expect(pins.login(context(), { loginIdentifier: email, pin: officialPin })).resolves.toBeDefined();
    expect(await auditCount("ACCESS_STAFF_PIN_RESET", onboard.userId!)).toBe(0);
  });
  it("does not let an in-flight old-PIN login survive a reset", async () => {
    const email = uniqueEmail("pin-reset-login-race");
    const onboard = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const cloudflarePrincipal = await access.resolvePrincipal(identity(`login-race-${suffix()}`, email));
    const setupPins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    const officialPin = onboard.initialPin === "102938" ? "564738" : "102938";
    await setupPins.rotateOwn(context(), cloudflarePrincipal, { currentPin: onboard.initialPin!, pin: officialPin });
    const manager = await createAdminActor(createCanonicalId<"center">());
    const resetService = new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER);
    let resetPin = "";
    let injected = false;
    const writer: AtomicWriter = { commit: async (statements) => {
      if (!injected) {
        injected = true;
        const reset = await resetService.execute(manager.context, manager.principal, { commandType: "RESET_STAFF_PIN", idempotencyKey: key(), userId: onboard.userId! });
        resetPin = reset.initialPin ?? "";
      }
      return db.batch(statements);
    } };
    const racingPins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER, () => new Date(), writer);
    await expect(racingPins.login(context(), { loginIdentifier: email, pin: officialPin })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_INVALID_CREDENTIALS" });
    expect(resetPin).toMatch(/^\d{6}$/);
    await expect(setupPins.login(context(), { loginIdentifier: email, pin: officialPin })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_INVALID_CREDENTIALS" });
    await expect(setupPins.login(context(), { loginIdentifier: email, pin: resetPin })).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_ROTATION_REQUIRED" });
  });

  it("does not resolve a Staff-PIN session after a concurrent reset revokes it", async () => {
    const email = uniqueEmail("pin-reset-resolve-race");
    const onboard = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const cloudflarePrincipal = await access.resolvePrincipal(identity(`resolve-race-${suffix()}`, email));
    const setupPins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    const officialPin = onboard.initialPin === "918273" ? "827364" : "918273";
    await setupPins.rotateOwn(context(), cloudflarePrincipal, { currentPin: onboard.initialPin!, pin: officialPin });
    const login = await setupPins.login(context(), { loginIdentifier: email, pin: officialPin });
    const manager = await createAdminActor(createCanonicalId<"center">());
    const resetService = new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER);
    let resetPin = "";
    let injected = false;
    const writer: AtomicWriter = { commit: async (statements) => {
      if (!injected) {
        injected = true;
        const reset = await resetService.execute(manager.context, manager.principal, { commandType: "RESET_STAFF_PIN", idempotencyKey: key(), userId: onboard.userId! });
        resetPin = reset.initialPin ?? "";
      }
      return db.batch(statements);
    } };
    const racingPins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER, () => new Date(), writer);
    await expect(racingPins.resolve(login.token)).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_SESSION_INVALID" });
    expect(resetPin).toMatch(/^\d{6}$/);
    await expect(setupPins.resolve(login.token)).rejects.toMatchObject({ code: "ACCESS_STAFF_PIN_SESSION_INVALID" });
  });

  it("exposes reset through the bounded BO route and rejects Manager-supplied PIN fields", async () => {
    const email = uniqueEmail("pin-reset-transport");
    const onboard = await execute(withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const principal = await access.resolvePrincipal(identity(`pin-reset-transport-${suffix()}`, email));
    const pins = new StaffPinService(db, TEST_STAFF_PIN_PEPPER);
    const officialPin = onboard.initialPin === "334455" ? "667788" : "334455";
    await pins.rotateOwn(context(), principal, { currentPin: onboard.initialPin!, pin: officialPin });
    const transportEnv = { ...env, STAFF_PIN_PEPPER: TEST_STAFF_PIN_PEPPER } as Env;
    const denied = await executeBoAccessRequest(transportEnv, { method: "POST", path: `access/users/${onboard.userId}/staff-pin/reset`, idempotencyKey: key(), body: { pin: "123456" } }, founderIdentity);
    expect(denied).toMatchObject({ status: 400, body: { error: { code: "PLATFORM_INVALID_INPUT" } } });
    await expect(pins.login(context(), { loginIdentifier: email, pin: officialPin })).resolves.toBeDefined();
    const response = await executeBoAccessRequest(transportEnv, { method: "POST", path: `access/users/${onboard.userId}/staff-pin/reset`, idempotencyKey: key(), body: {} }, founderIdentity);
    expect(response.status).toBe(200);
    const resetBody = response.body as { data?: { commandType?: string; userId?: string; initialPin?: string } };
    expect(resetBody.data).toMatchObject({ commandType: "RESET_STAFF_PIN", userId: onboard.userId });
    expect(resetBody.data?.initialPin).toMatch(/^\d{6}$/);
  });

  it("supports multiple explicit roles and scopes", async () => {
    const centerId = createCanonicalId<"center">();
    const result = await execute(withAccess(key(), uniqueEmail("multi-role"), [
      { roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null },
      { roleId: secondRoleId, scopeType: "CENTER", scopeId: centerId },
    ]));
    expect(result.assignmentIds).toHaveLength(2);
    const rows = await db.prepare(`SELECT scope_type scopeType,scope_id scopeId FROM access_role_assignments WHERE user_id=? ORDER BY scope_type`).bind(result.userId).all();
    expect(rows.results).toEqual([{ scopeType: "CENTER", scopeId: centerId }, { scopeType: "GLOBAL", scopeId: null }]);
  });

  it("rejects zero roles before any mutation", async () => {
    const before = await graphCounts();
    await expect(execute(withAccess(key(), uniqueEmail("roleless"), []))).rejects.toMatchObject({ code: "ROLE_REQUIRED_FOR_STAFF_ACCESS" });
    expect(await graphCounts()).toEqual(before);
  });

  it("rejects Founder and inactive roles", async () => {
    const founderRole = await db.prepare(`SELECT id FROM access_roles WHERE role_key='founder'`).first<{ id: string }>();
    await expect(execute(withAccess(key(), uniqueEmail("founder-role"), [{ roleId: parseCanonicalId<"access_role">(founderRole!.id), scopeType: "GLOBAL", scopeId: null }]))).rejects.toMatchObject({ code: "ACCESS_PROTECTED_FOUNDER" });
    const inactive = await access.createRole(context(), founder, { roleKey: `inactive-${suffix()}`, displayName: "Inactive" });
    await access.archiveRole(context(), founder, inactive);
    await expect(execute(withAccess(key(), uniqueEmail("inactive-role"), [{ roleId: inactive, scopeType: "GLOBAL", scopeId: null }]))).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ACCESS_ROLE_INACTIVE" });
    await expect(execute(withAccess(key(), uniqueEmail("missing-role"), [{ roleId: createCanonicalId<"access_role">(), scopeType: "GLOBAL", scopeId: null }]))).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ACCESS_ROLE_NOT_FOUND" });
  });

  it("returns stable validation failures for invalid Staff and scope input", async () => {
    await expect(execute({ commandType: "ONBOARD_STAFF_RECORD_ONLY", idempotencyKey: key(), staff: { displayLabel: "   " } })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_INVALID_INPUT" });
    await expect(execute(withAccess(key(), uniqueEmail("bad-scope"), [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: createCanonicalId<"center">() }]))).rejects.toMatchObject({ code: "PLATFORM_INVALID_INPUT" });
  });

  it("enforces role-assignment scope authorization server-side", async () => {
    const centerA = createCanonicalId<"center">();
    const centerB = createCanonicalId<"center">();
    const actor = await createAdminActor(centerA);
    const command = withAccess(key(), uniqueEmail("unauthorized-scope"), [{ roleId: staffRoleId, scopeType: "CENTER", scopeId: centerB }]);
    await expect(new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER).execute(actor.context, actor.principal, command)).rejects.toMatchObject({ code: "ACCESS_PERMISSION_DENIED" });
  });

  it("rejects duplicate normalized email without a partial StaffMember", async () => {
    const email = uniqueEmail("duplicate");
    await access.createUser(context(), founder, { email: email.toUpperCase() });
    const before = await graphCounts();
    await expect(execute(withAccess(key(), `  ${email}  `, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]))).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ACCESS_EMAIL_CONFLICT" });
    expect(await graphCounts()).toEqual(before);
  });

  it("provisions access later without recreating StaffMember", async () => {
    const staffOnly = await execute({ commandType: "ONBOARD_STAFF_RECORD_ONLY", idempotencyKey: key(), staff: { displayLabel: "Later Access" } });
    const beforeStaff = (await graphCounts()).staff;
    const result = await execute({ commandType: "PROVISION_ACCESS_FOR_STAFF", idempotencyKey: key(), staffMemberId: staffOnly.staffMemberId, email: uniqueEmail("later"), assignments: [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }] });
    expect(result.staffMemberId).toBe(staffOnly.staffMemberId);
    expect((await graphCounts()).staff).toBe(beforeStaff);
    expect(await auditCount("WORKFORCE_STAFF_ACCESS_PROVISIONED", staffOnly.staffMemberId)).toBe(1);
  });

  it("rejects missing, inactive, and already-linked StaffMembers", async () => {
    await expect(execute({ commandType: "PROVISION_ACCESS_FOR_STAFF", idempotencyKey: key(), staffMemberId: createCanonicalId<"staff_member">(), email: uniqueEmail("missing"), assignments: [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }] })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_MEMBER_NOT_FOUND" });
    const inactive = await insertStaff("Inactive", "inactive");
    await expect(execute({ commandType: "PROVISION_ACCESS_FOR_STAFF", idempotencyKey: key(), staffMemberId: inactive, email: uniqueEmail("inactive"), assignments: [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }] })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_MEMBER_INACTIVE" });
    const linked = await insertStaff("Linked", "active");
    const linkedUser = await access.createUser(context(), founder, { email: uniqueEmail("linked-existing") });
    await access.linkVerifiedStaffMember(context(), founder, linkedUser, { staffMemberId: linked, active: true });
    await expect(execute({ commandType: "PROVISION_ACCESS_FOR_STAFF", idempotencyKey: key(), staffMemberId: linked, email: uniqueEmail("linked-new"), assignments: [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }] })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ACCESS_LINK_CONFLICT" });
  });

  it("replays the same durable receipt without duplicate state or audits", async () => {
    const idempotencyKey = key();
    const command = withAccess(idempotencyKey, uniqueEmail("replay"), [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]);
    const first = await execute(command);
    const before = await graphCounts();
    const auditBefore = await auditCount("WORKFORCE_STAFF_ONBOARDED", first.staffMemberId);
    const replay = await execute(command);
    const { initialPin, ...canonicalFirst } = first;
    expect(initialPin).toMatch(/^\d{6}$/);
    expect(replay).toEqual(canonicalFirst);
    expect(replay).not.toHaveProperty("initialPin");
    expect(await graphCounts()).toEqual(before);
    expect(await auditCount("WORKFORCE_STAFF_ONBOARDED", first.staffMemberId)).toBe(auditBefore);
  });

  it("conflicts when an idempotency key is reused for a different request", async () => {
    const idempotencyKey = key();
    await execute({ commandType: "ONBOARD_STAFF_RECORD_ONLY", idempotencyKey, staff: { displayLabel: "Original" } });
    await expect(execute({ commandType: "ONBOARD_STAFF_RECORD_ONLY", idempotencyKey, staff: { displayLabel: "Different" } })).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_IDEMPOTENCY_CONFLICT" });
  });

  it("fails closed on malformed or impossible success receipts", async () => {
    const idempotencyKey = key();
    const command: StaffOnboardingCommand = { commandType: "ONBOARD_STAFF_RECORD_ONLY", idempotencyKey, staff: { displayLabel: "Receipt Integrity" } };
    await execute(command);
    const receipt = await db.prepare(`SELECT id FROM workforce_staff_onboarding_commands ORDER BY created_at DESC,id DESC LIMIT 1`).first<{ id: string }>();
    await db.prepare(`UPDATE workforce_staff_onboarding_commands SET result_json=? WHERE id=?`).bind(JSON.stringify({ commandType: command.commandType, staffMemberId: createCanonicalId<"staff_member">(), assignmentIds: [], accessState: "NOT_PROVISIONED" }), receipt!.id).run();
    await expect(execute(command)).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_RECEIPT_INTEGRITY_ERROR" });
  });

  it("resolves same-key concurrency as one canonical command", async () => {
    const command = withAccess(key(), uniqueEmail("concurrent-replay"), [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]);
    const settled = await Promise.all([execute(command), execute(command)]);
    const canonical = settled.map((result) => {
      const copy = { ...result };
      delete copy.initialPin;
      return copy;
    });
    expect(canonical[0]).toEqual(canonical[1]);
    expect(settled.filter((result) => /^\d{6}$/.test(result.initialPin ?? ""))).toHaveLength(1);
    expect(await auditCount("WORKFORCE_STAFF_ONBOARDED", settled[0].staffMemberId)).toBe(1);
  });

  it("lets database uniqueness resolve different-key email races without partial graphs", async () => {
    const email = uniqueEmail("concurrent-email");
    const before = await graphCounts();
    const commands = [key(), key()].map((idempotencyKey) => withAccess(idempotencyKey, email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]));
    const settled = await Promise.allSettled(commands.map(execute));
    expect(settled.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(settled.filter((item) => item.status === "rejected")).toHaveLength(1);
    const after = await graphCounts();
    expect(after.staff).toBe(before.staff + 1);
    expect(after.users).toBe(before.users + 1);
    expect(after.identities).toBe(before.identities + 1);
    expect(after.assignments).toBe(before.assignments + 1);
    expect(after.receipts).toBe(before.receipts + 1);
  });

  it("rolls back the full graph when the atomic writer fails at prepared-statement boundaries", async () => {
    for (const failureIndex of [0, 2, 5, 8]) {
      const email = uniqueEmail(`atomic-${failureIndex}`);
      const before = await graphCounts();
      const writer: AtomicWriter = {
        commit: async (statements) => {
          const failure = db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES('invalid',NULL,'active','x','x')`);
          const index = Math.min(failureIndex, statements.length);
          return db.batch([...statements.slice(0, index), failure, ...statements.slice(index)]);
        },
      };
      await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(context(), founder, withAccess(key(), email, [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]))).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
      expect(await graphCounts()).toEqual(before);
    }
  });

  it("rolls back Staff, Access, and PIN together when the atomic batch fails", async () => {
    const before = await graphCounts(), beforePins = Number((await db.prepare(`SELECT count(*) count FROM access_staff_pin_credentials`).first<{ count: number }>())?.count ?? 0);
    const writer: AtomicWriter = { commit: async (statements) => { const failure = db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES('invalid',NULL,'active','x','x')`); const index = Math.max(1, statements.length - 1); return db.batch([...statements.slice(0, index), failure, ...statements.slice(index)]); } };
    const command = withAccess(key(), uniqueEmail("atomic-pin-rollback"), [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]);
    await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(context(), founder, command)).rejects.toMatchObject({ code: "WORKFORCE_STAFF_ONBOARDING_CONFLICT" });
    expect(await graphCounts()).toEqual(before);
    expect(Number((await db.prepare(`SELECT count(*) count FROM access_staff_pin_credentials`).first<{ count: number }>())?.count ?? 0)).toBe(beforePins);
  });

  it("returns a stable private dependency failure without claiming success", async () => {
    const before = await graphCounts();
    const writer: AtomicWriter = { commit: () => Promise.reject(new Error("private database unavailable")) };
    await expect(new StaffOnboardingService(db, writer, TEST_STAFF_PIN_PEPPER).execute(context(), founder, withAccess(key(), uniqueEmail("dependency"), [{ roleId: staffRoleId, scopeType: "GLOBAL", scopeId: null }]))).rejects.toMatchObject({ code: "PLATFORM_DATABASE_UNAVAILABLE", retryable: false });
    expect(await graphCounts()).toEqual(before);
  });

  it("exposes only the bounded authenticated private BO response", async () => {
    const response = await executeBoAccessRequest(env, { method: "POST", path: "workforce/staff-onboarding", idempotencyKey: key(), body: { commandType: "ONBOARD_STAFF_RECORD_ONLY", staff: { displayLabel: "Transport Staff", governmentId: "private-id" } } }, founderIdentity);
    expect(response.status).toBe(201);
    expect(Object.keys((response.body as { data: object }).data).sort()).toEqual(["accessState", "assignmentIds", "commandType", "staffMemberId"]);
    expect(JSON.stringify(response.body)).not.toContain("private-id");
    const unknown = await executeBoAccessRequest(env, { method: "POST", path: "workforce/staff-onboarding", idempotencyKey: key(), body: { commandType: "ONBOARD_STAFF_RECORD_ONLY", staff: { displayLabel: "Denied" } } }, identity(`unknown-${suffix()}`, uniqueEmail("unknown")));
    expect(unknown.status).toBe(403);
    expect(unknown.body).toMatchObject({ error: { code: "ACCESS_PRINCIPAL_UNKNOWN" } });
    const entryOnly = await createEntryOnlyActor();
    const forbidden = await executeBoAccessRequest(env, { method: "POST", path: "workforce/staff-onboarding", idempotencyKey: key(), body: { commandType: "ONBOARD_STAFF_RECORD_ONLY", staff: { displayLabel: "Forbidden" } } }, entryOnly);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
    expect((await SELF.fetch("https://core.test/internal/bo/workforce/staff-onboarding", { method: "POST" })).status).toBe(404);
  });

  it("keeps aggregate audit free of Staff PII and the raw idempotency key", async () => {
    const idempotencyKey = key();
    const result = await execute({ commandType: "ONBOARD_STAFF_RECORD_ONLY", idempotencyKey, staff: { displayLabel: "Audit Private", mobile: "+84123456789", governmentId: "secret-government-id" } });
    const row = await db.prepare(`SELECT payload_json payload FROM audit_events WHERE action='WORKFORCE_STAFF_ONBOARDED' AND subject_id=?`).bind(result.staffMemberId).first<{ payload: string }>();
    expect(row?.payload).not.toContain("Audit Private");
    expect(row?.payload).not.toContain("+84123456789");
    expect(row?.payload).not.toContain("secret-government-id");
    expect(row?.payload).not.toContain(idempotencyKey);
    expect(row?.payload).not.toContain(founder.email);
  });
});

async function execute(command: StaffOnboardingCommand): Promise<StaffOnboardingResult> { return new StaffOnboardingService(db, undefined, TEST_STAFF_PIN_PEPPER).execute(context(), founder, command); }
function withAccess(idempotencyKey: string, email: string, assignments: Extract<StaffOnboardingCommand, { commandType: "ONBOARD_STAFF_WITH_ACCESS" }>["assignments"]): StaffOnboardingCommand { return { commandType: "ONBOARD_STAFF_WITH_ACCESS", idempotencyKey, staff: { displayLabel: `Staff ${suffix()}` }, email, assignments }; }
function context(): RequestContext { return { ...createRequestContext("development"), actor: founder ? { actorType: "user", actorId: founder.userId, subject: founder.externalSubject, email: founder.email } : undefined } as RequestContext; }
function suffix(): string { return crypto.randomUUID().replaceAll("-", "").slice(0, 12); }
function key(): string { return `idem-${crypto.randomUUID()}`; }
function uniqueEmail(prefix: string): string { return `${prefix}-${suffix()}@pino.invalid`; }
function identity(subject: string, email: string): VerifiedAccessIdentity { return { provider: "cloudflare_access", subject, email, issuer: "https://pino.cloudflareaccess.com", audience: ["bo"], expiresAt: 4_102_444_800 }; }

async function insertStaff(label: string, status: "active" | "inactive") {
  const id = createCanonicalId<"staff_member">(); const at = new Date().toISOString();
  await db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,?,?,?)`).bind(id, label, status, at, at).run();
  return id;
}

async function createAdminActor(centerId: ReturnType<typeof createCanonicalId<"center">>) {
  const email = uniqueEmail("scoped-admin");
  const userId = await access.createUser(context(), founder, { email });
  const globalRole = await access.createRole(context(), founder, { roleKey: `admin-global-${suffix()}`, displayName: "Onboarding Admin Global", permissionKeys: ["team.bo.access", "staff.record.create", "access.user.manage"] });
  const scopedRole = await access.createRole(context(), founder, { roleKey: `admin-scope-${suffix()}`, displayName: "Onboarding Admin Scoped", permissionKeys: ["access.role.assign"] });
  await access.assignRole(context(), founder, { userId, roleId: globalRole, scopeType: "GLOBAL", scopeId: null });
  await access.assignRole(context(), founder, { userId, roleId: scopedRole, scopeType: "CENTER", scopeId: centerId });
  const subject = `scoped-admin-${suffix()}`;
  const principal = await access.resolvePrincipal(identity(subject, email));
  return { principal, context: { ...createRequestContext("development"), actor: { actorType: "user" as const, actorId: principal.userId, subject, email } } };
}

async function createEntryOnlyActor(): Promise<VerifiedAccessIdentity> {
  const email = uniqueEmail("entry-only");
  const userId = await access.createUser(context(), founder, { email });
  const roleId = await access.createRole(context(), founder, { roleKey: `entry-only-${suffix()}`, displayName: "Entry only", permissionKeys: ["team.bo.access"] });
  await access.assignRole(context(), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return identity(`entry-only-${suffix()}`, email);
}

async function graphCounts() {
  const row = await db.prepare(`SELECT (SELECT count(*) FROM workforce_staff_members) staff,(SELECT count(*) FROM access_users) users,(SELECT count(*) FROM access_user_external_identities) identities,(SELECT count(*) FROM access_role_assignments) assignments,(SELECT count(*) FROM workforce_staff_onboarding_commands) receipts`).first<{ staff: number; users: number; identities: number; assignments: number; receipts: number }>();
  return { staff: Number(row!.staff), users: Number(row!.users), identities: Number(row!.identities), assignments: Number(row!.assignments), receipts: Number(row!.receipts) };
}
async function auditCount(action: string, subjectId: string): Promise<number> { const row = await db.prepare(`SELECT count(*) count FROM audit_events WHERE action=? AND subject_id=?`).bind(action, subjectId).first<{ count: number }>(); return Number(row?.count ?? 0); }
