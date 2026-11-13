import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext, type RequestContext } from "../src/app/request-context";
import { ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import { deriveParentPinVerifier, ParentPinService } from "../src/modules/identity/application/parent-pin-service";
import { ParentStudentAccessService } from "../src/modules/identity/application/parent-student-access-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import type { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PARENT_PIN_PBKDF2_ITERATIONS } from "../src/modules/identity/domain/parent-pin";
import { LocalParentOtpDeliveryAdapter } from "../src/modules/identity/infrastructure/otp/local-parent-otp-delivery-adapter";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { parentMemberAuth, type ParentMemberAuthDependencies } from "../src/transport/http/routes/parent-member-auth";
import { dispatchLearnerDeliveryControlPlane } from "../src/transport/bo/learner-delivery-control-plane";

const db = env.DB;
const PEPPER = "test-only-parent-pin-pepper-material-32-bytes";
const BASE_AT = "2026-08-25T00:00:00.000Z";

describe("Parent PIN cryptography and format", () => {
  it("uses parent-bound HMAC peppering, random salt, and exactly 100000 PBKDF2 iterations", async () => {
    const parentA = "00000000-0000-7000-8000-000000000001";
    const parentB = "00000000-0000-7000-8000-000000000002";
    const saltA = new Uint8Array(16);
    const saltB = new Uint8Array(16).fill(1);
    const base = await deriveParentPinVerifier(parentA, "000000", PEPPER, saltA);
    expect(PARENT_PIN_PBKDF2_ITERATIONS).toBe(100_000);
    expect(await deriveParentPinVerifier(parentA, "000000", PEPPER, saltA)).toEqual(base);
    expect(await deriveParentPinVerifier(parentA, "000000", `${PEPPER}-different`, saltA)).not.toEqual(base);
    expect(await deriveParentPinVerifier(parentA, "000000", PEPPER, saltB)).not.toEqual(base);
    expect(await deriveParentPinVerifier(parentB, "000000", PEPPER, saltA)).not.toEqual(base);
    expect(await deriveParentPinVerifier(parentA, "000001", PEPPER, saltA)).not.toEqual(base);
  });

  it.each(["12345", "1234567", "abcdef", "12 345", " 123456", "123456 "])("rejects malformed PIN %j", async (pin) => {
    const f = await fixture(`format-${encodeURIComponent(pin)}`);
    const response = await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin }));
    expect(response.status).toBe(400);
  });
});

describe("Parent PIN issuance, authentication, and change", () => {
  it("issues a random 72-hour one-time temporary credential without persisting or auditing plaintext", async () => {
    const f = await fixture("issue");
    const result = await f.pin.issueInitialParentPin(staffContext(), f.parentId, BASE_AT);
    expect(result.temporaryPin).toMatch(/^\d{6}$/);
    expect(result.expiresAt).toBe("2026-08-28T00:00:00.000Z");
    const row = await db.prepare("SELECT * FROM parent_pin_credentials WHERE parent_user_id=?").bind(f.parentId).first<Record<string, unknown>>();
    expect(row).toMatchObject({ must_change: 1, status: "ACTIVE", failed_attempt_count: 0, locked_until: null, credential_version: 1 });
    expect(JSON.stringify(row)).not.toContain(result.temporaryPin);
    const audits = await db.prepare("SELECT payload_json FROM audit_events WHERE action='identity.parent_pin_issued' AND subject_id=?").bind(f.parentId).all<{ payload_json: string }>();
    expect(audits.results).toHaveLength(1);
    expect(JSON.stringify(audits.results)).not.toContain(result.temporaryPin);
    await expect(f.pin.issueInitialParentPin(staffContext(), f.parentId, BASE_AT)).rejects.toMatchObject({ code: "PLATFORM_CONFLICT" });
  });

  it("collapses unknown, wrong, expired, revoked, inactive, retired, and locked credentials to one public failure", async () => {
    const fixtures = await Promise.all([fixture("wrong"), fixture("expired"), fixture("revoked"), fixture("inactive"), fixture("retired"), fixture("locked")]);
    const issued = await Promise.all(fixtures.map(f => f.pin.issueInitialParentPin(staffContext(), f.parentId, BASE_AT)));
    fixtures[1].setAt("2026-08-28T00:00:00.000Z");
    await db.prepare("UPDATE parent_pin_credentials SET status='REVOKED' WHERE parent_user_id=?").bind(fixtures[2].parentId).run();
    await db.prepare("UPDATE parent_users SET status='INACTIVE' WHERE id=?").bind(fixtures[3].parentId).run();
    await db.prepare("UPDATE parent_contact_identifiers SET retired_at=? WHERE parent_user_id=?").bind(BASE_AT, fixtures[4].parentId).run();
    await db.prepare("UPDATE parent_pin_credentials SET failed_attempt_count=5,locked_until='2026-08-25T00:15:00.000Z' WHERE parent_user_id=?").bind(fixtures[5].parentId).run();
    const attempts = [
      (await fixture("unknown-target")).request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: "+84999999999", pin: "123456" })),
      fixtures[0].request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: fixtures[0].phone, pin: wrong(atIndex(issued, 0).temporaryPin) })),
      ...fixtures.slice(1).map((f, index) => f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: atIndex(issued, index + 1).temporaryPin }))),
    ];
    const responses = await Promise.all(attempts);
    const bodies = await Promise.all(responses.map(response => response.json<{ error: { code: string; message: string } }>()));
    expect(responses.map(response => response.status)).toEqual(Array(responses.length).fill(401));
    expect(new Set(bodies.map(body => `${body.error.code}:${body.error.message}`)).size).toBe(1);
  });

  it("locks on the fifth consecutive failure, remains locked for 15 minutes, then resets on success", async () => {
    const f = await fixture("lockout");
    const issued = await f.pin.issueInitialParentPin(staffContext(), f.parentId, BASE_AT);
    for (let count = 1; count <= 5; count += 1) {
      const response = await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: wrong(issued.temporaryPin) }));
      expect(response.status).toBe(401);
      const row = await db.prepare("SELECT failed_attempt_count,locked_until FROM parent_pin_credentials WHERE parent_user_id=?").bind(f.parentId).first<{ failed_attempt_count: number; locked_until: string | null }>();
      expect(row?.failed_attempt_count).toBe(count);
      expect(row?.locked_until).toBe(count === 5 ? "2026-08-25T00:15:00.000Z" : null);
    }
    expect((await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin }))).status).toBe(401);
    f.setAt("2026-08-25T00:15:00.000Z");
    const success = await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin }));
    expect(success.status).toBe(200);
    expect(await data<{ authState: string }>(success)).toMatchObject({ authState: "PIN_CHANGE_REQUIRED" });
    expect(await db.prepare("SELECT failed_attempt_count,locked_until FROM parent_pin_credentials WHERE parent_user_id=?").bind(f.parentId).first()).toEqual({ failed_attempt_count: 0, locked_until: null });
  });

  it("forces a restricted one-time flow, denies member reads, changes PIN, and issues normal 90-day sessions", async () => {
    const f = await fixture("change");
    const issued = await f.pin.issueInitialParentPin(staffContext(), f.parentId, BASE_AT);
    const temporaryLogin = await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin }));
    const restricted = await data<{ authState: string; token: string; expiresAt: string }>(temporaryLogin);
    expect(restricted).toMatchObject({ authState: "PIN_CHANGE_REQUIRED", expiresAt: "2026-08-25T00:15:00.000Z" });
    expect((await f.request("/v1/member/students", bearer(restricted.token))).status).toBe(401);
    expect((await f.request("/v1/parent-auth/pin/change", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${restricted.token}` }, body: JSON.stringify({ newPin: issued.temporaryPin }) })).status).toBe(400);
    expect((await f.request("/v1/parent-auth/pin/change", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${"x".repeat(43)}` }, body: JSON.stringify({ newPin: "654321" }) })).status).toBe(401);
    const changed = await f.request("/v1/parent-auth/pin/change", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${restricted.token}` }, body: JSON.stringify({ newPin: "654321" }) });
    const full = await data<{ authState: string; token: string; expiresAt: string }>(changed);
    expect(full).toMatchObject({ authState: "AUTHENTICATED", expiresAt: "2026-11-23T00:00:00.000Z" });
    expect((await f.request("/v1/member/session", bearer(full.token))).status).toBe(200);
    expect((await f.request("/v1/member/students", bearer(full.token))).status).toBe(200);
    expect((await f.request("/v1/parent-auth/pin/change", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${full.token}` }, body: JSON.stringify({ newPin: "111111" }) })).status).toBe(401);
    expect((await f.request("/v1/parent-auth/pin/change", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${restricted.token}` }, body: JSON.stringify({ newPin: "111111" }) })).status).toBe(401);
    expect((await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin }))).status).toBe(401);
    const normal = await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: "654321" }));
    expect(await data<{ authState: string }>(normal)).toMatchObject({ authState: "AUTHENTICATED" });
    expect(await db.prepare("SELECT credential_version,must_change,expires_at,failed_attempt_count,locked_until FROM parent_pin_credentials WHERE parent_user_id=?").bind(f.parentId).first())
      .toEqual({ credential_version: 2, must_change: 0, expires_at: null, failed_attempt_count: 0, locked_until: null });
  });

  it("reset requires staff, revokes every full session, invalidates the old PIN, and clears lock state", async () => {
    const f = await fixture("reset");
    await expect(f.pin.resetParentPin(createRequestContext("development"), f.parentId, BASE_AT)).rejects.toMatchObject({ code: "IDENTITY_UNAUTHORIZED" });
    const issued = await f.pin.issueInitialParentPin(staffContext(), f.parentId, BASE_AT);
    const restricted = await data<{ token: string }>(await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin })));
    const full = await data<{ token: string }>(await f.request("/v1/parent-auth/pin/change", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${restricted.token}` }, body: JSON.stringify({ newPin: "222222" }) }));
    await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: "333333" }));
    const reset = await f.pin.resetParentPin(staffContext(), f.parentId, BASE_AT);
    expect(reset.temporaryPin).toMatch(/^\d{6}$/);
    expect(await db.prepare("SELECT must_change,failed_attempt_count,locked_until FROM parent_pin_credentials WHERE parent_user_id=?").bind(f.parentId).first()).toEqual({ must_change: 1, failed_attempt_count: 0, locked_until: null });
    expect((await f.request("/v1/member/session", bearer(full.token))).status).toBe(401);
    expect((await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: "222222" }))).status).toBe(401);
    const audit = await db.prepare("SELECT actor_type,actor_id,payload_json FROM audit_events WHERE action='identity.parent_pin_reset' AND subject_id=? ORDER BY occurred_at DESC LIMIT 1").bind(f.parentId).first<{ actor_type: string; actor_id: string; payload_json: string }>();
    expect(audit).toMatchObject({ actor_type: "user" });
    expect(audit?.actor_id).toBeTruthy();
    expect(audit?.payload_json).not.toContain(reset.temporaryPin);
  });

  it("rejects EMAIL before lookup and never invokes an OTP provider during PIN login", async () => {
    const f = await fixture("provider-independent");
    const issued = await f.pin.issueInitialParentPin(staffContext(), f.parentId, BASE_AT);
    const provider = { deliver: vi.fn(() => Promise.reject(new Error("must not run"))) };
    f.dependencies.auth = new ParentAuthService(db, provider, f.dependencies.clock);
    const email = await f.request("/v1/parent-auth/pin/login", post({ identifierType: "EMAIL", identifierValue: "private@example.com", pin: issued.temporaryPin }));
    expect(email.status).toBe(400);
    const phone = await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin }));
    expect(phone.status).toBe(200);
    expect(provider.deliver).not.toHaveBeenCalled();
  });

  it("uses the provider-free default staging composition without Zalo or SpeedSMS credentials", async () => {
    const f = await fixture("default-staging");
    const issued = await f.pin.issueInitialParentPin(staffContext(), f.parentId, new Date().toISOString());
    const context = createRequestContext("staging");
    const response = await parentMemberAuth(
      new Request("https://core.test/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin })),
      { DB: db, APP_ENV: "staging", PARENT_PIN_PEPPER: PEPPER },
      context,
    );
    if (!response) throw new Error("Parent PIN route was not matched");
    expect(response?.status).toBe(200);
    expect(await data<{ authState: string }>(response)).toMatchObject({ authState: "PIN_CHANGE_REQUIRED" });
  });

  it("uses the provider-free default production composition without Zalo or SpeedSMS credentials", async () => {
    const f = await fixture("default-production");
    const issued = await f.pin.issueInitialParentPin(staffContext(), f.parentId, new Date().toISOString());
    const context = createRequestContext("production");
    const response = await parentMemberAuth(
      new Request("https://core.test/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin })),
      { DB: db, APP_ENV: "production", PARENT_PIN_PEPPER: PEPPER },
      context,
    );
    if (!response) throw new Error("Parent PIN route was not matched");
    expect(response.status).toBe(200);
    expect(await data<{ authState: string }>(response)).toMatchObject({ authState: "PIN_CHANGE_REQUIRED" });
  });

  it("exposes issue/reset only through a BO permission check and never through public fetch", async () => {
    const f = await fixture("bo-command");
    const principal: AccessPrincipal = { userId: createCanonicalId(), staffMemberId: null, externalProvider: "local_password", externalSubject: "pin-staff", email: "pin-staff@pino.invalid" };
    const authorizeSurface = vi.fn(() => Promise.resolve());
    const authorize = vi.fn(() => Promise.resolve());
    const access = { authorizeSurface, authorize } as unknown as AccessService;
    const context: RequestContext = { ...createRequestContext("development"), actor: { actorType: "user", actorId: principal.userId, subject: principal.externalSubject, email: principal.email } };
    const result = await dispatchLearnerDeliveryControlPlane(
      { DB: db, APP_ENV: "development", PARENT_PIN_PEPPER: PEPPER } as Env,
      context,
      access,
      principal,
      { method: "POST", path: `identity/parents/${f.parentId}/pin/issue-initial`, body: {} },
    );
    expect(result.status).toBe(201);
    expect(result.body.data).toMatchObject({ command: "ISSUE_INITIAL_PARENT_PIN" });
    expect(authorize).toHaveBeenCalledWith(principal, "identity.parent_pin.manage", {});
    expect((await f.request(`/identity/parents/${f.parentId}/pin/reset`, post({}))).status).toBe(404);
  });
});

describe("PAP-1887 / Epic PAP-1832 — trusted Afterschool absolute session policy", () => {
  it("caps first-change full session in Core D1 at 30 days and rejects at the exact deadline", async () => {
    const f = await fixture("afterschool-30day-change");
    const scoped = new ParentPinService(db, PEPPER, f.dependencies.clock, "AFTERSCHOOL");
    f.dependencies.pin = scoped;
    const issued = await scoped.issueInitialParentPin(staffContext(), f.parentId, BASE_AT);
    const login = await data<{ authState: string; token: string; expiresAt: string }>(
      await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin })),
    );
    expect(login).toMatchObject({ authState: "PIN_CHANGE_REQUIRED", expiresAt: "2026-08-25T00:15:00.000Z" });
    const changed = await data<{ authState: string; token: string; expiresAt: string }>(
      await f.request("/v1/parent-auth/pin/change", {
        method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + login.token },
        body: JSON.stringify({ newPin: "357951" }),
      }),
    );
    expect(changed).toMatchObject({ authState: "AUTHENTICATED", expiresAt: "2026-09-24T00:00:00.000Z" });
    const persisted = await db.prepare("SELECT expires_at FROM parent_auth_sessions WHERE parent_user_id=? ORDER BY issued_at DESC LIMIT 1")
      .bind(f.parentId).first<{ expires_at: string }>();
    expect(persisted?.expires_at).toBe(changed.expiresAt);
    f.setAt("2026-09-23T23:59:59.999Z");
    expect((await f.request("/v1/member/session", bearer(changed.token))).status).toBe(200);
    f.setAt("2026-09-24T00:00:00.000Z");
    expect((await f.request("/v1/member/session", bearer(changed.token))).status).toBe(401);
  });

  it("caps returning Afterschool PIN login to 30d while legacy is 90d and client cannot select policy", async () => {
    const f = await fixture("afterschool-30day-returning");
    const scoped = new ParentPinService(db, PEPPER, f.dependencies.clock, "AFTERSCHOOL");
    f.dependencies.pin = scoped;
    const issued = await scoped.issueInitialParentPin(staffContext(), f.parentId, BASE_AT);
    const restricted = await data<{ token: string }>(
      await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: issued.temporaryPin })),
    );
    await f.request("/v1/parent-auth/pin/change", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + restricted.token },
      body: JSON.stringify({ newPin: "975311" }),
    });
    const returning = await data<{ authState: string; expiresAt: string }>(
      await f.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: f.phone, pin: "975311" })),
    );
    expect(returning).toMatchObject({ authState: "AUTHENTICATED", expiresAt: "2026-09-24T00:00:00.000Z" });

    const legacy = await fixture("afterschool-legacy-unaffected");
    const first = await legacy.pin.issueInitialParentPin(staffContext(), legacy.parentId, BASE_AT);
    const legacyRestricted = await data<{ token: string }>(
      await legacy.request("/v1/parent-auth/pin/login", post({ identifierType: "PHONE", identifierValue: legacy.phone, pin: first.temporaryPin })),
    );
    const legacyChanged = await data<{ expiresAt: string }>(await legacy.request("/v1/parent-auth/pin/change", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + legacyRestricted.token },
      body: JSON.stringify({ newPin: "175943" }),
    }));
    expect(legacyChanged.expiresAt).toBe("2026-11-23T00:00:00.000Z");
    const forgedClientHeader = await data<{ expiresAt: string }>(await legacy.request("/v1/parent-auth/pin/login", {
      method: "POST", headers: { "content-type": "application/json", "x-afterschool-session": "true" },
      body: JSON.stringify({ identifierType: "PHONE", identifierValue: legacy.phone, pin: "175943" }),
    }));
    expect(forgedClientHeader.expiresAt).toBe("2026-11-23T00:00:00.000Z");
    expect((await legacy.request("/v1/parent-auth/pin/login", post({
      identifierType: "PHONE", identifierValue: legacy.phone, pin: "175943", sessionPolicy: "AFTERSCHOOL",
    }))).status).toBe(400);
  });
});
interface Fixture {
  parentId: CanonicalId<"parent_user">;
  phone: string;
  pin: ParentPinService;
  dependencies: ParentMemberAuthDependencies;
  setAt(value: string): void;
  request(path: string, init?: RequestInit): Promise<Response>;
}

async function fixture(seed: string): Promise<Fixture> {
  let now = BASE_AT;
  const clock = () => new Date(now);
  const parents = new ParentUserService(db, clock);
  const phone = uniquePhone();
  const parent = await parents.create(createRequestContext("development"), { displayName: `PIN ${seed}`, contacts: [{ identifierType: "PHONE", value: phone, isPrimary: true }] });
  const pin = new ParentPinService(db, PEPPER, clock);
  const dependencies: ParentMemberAuthDependencies = {
    auth: new ParentAuthService(db, new LocalParentOtpDeliveryAdapter("development"), clock),
    pin,
    parents,
    students: new ParentStudentAccessService(db),
    clock,
  };
  return {
    parentId: parent.id,
    phone,
    pin,
    dependencies,
    setAt(value) { now = value; },
    async request(path, init = {}) {
      const context = createRequestContext("development");
      try { return (await parentMemberAuth(new Request(`https://core.test${path}`, init), { DB: db, APP_ENV: "development" }, context, dependencies)) ?? new Response(null, { status: 404 }); }
      catch (error) {
        const domain = error as { code?: string; message?: string; httpStatus?: number };
        return Response.json({ error: { code: domain.code ?? "INTERNAL", message: domain.message ?? "Internal" } }, { status: domain.httpStatus ?? 500 });
      }
    },
  };
}

function staffContext(): RequestContext {
  return { ...createRequestContext("development"), actor: { actorType: "user", actorId: createCanonicalId<"access_user">(), subject: "pin-operator" } };
}
function post(body: Record<string, unknown>): RequestInit { return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }; }
function bearer(token: string): RequestInit { return { headers: { authorization: `Bearer ${token}` } }; }
function wrong(pin: string): string { return pin === "999999" ? "000000" : "999999"; }
function atIndex<T>(values: readonly T[], index: number): T { const value = values[index]; if (value === undefined) throw new Error("Test fixture index is missing"); return value; }
async function data<T>(response: Response): Promise<T> { return (await response.json<{ data: T }>()).data; }
let phoneSequence = 80_000_000;
function uniquePhone(): string { return `+849${phoneSequence++}`; }
