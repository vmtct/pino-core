import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import { ParentStudentAccessService } from "../src/modules/identity/application/parent-student-access-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { LocalParentOtpDeliveryAdapter } from "../src/modules/identity/infrastructure/otp/local-parent-otp-delivery-adapter";
import { toErrorResponse } from "../src/platform/errors/error-response";
import type { CanonicalId } from "../src/platform/ids/canonical-id";
import { parentMemberAuth, type ParentMemberAuthDependencies } from "../src/transport/http/routes/parent-member-auth";

const db = env.DB;
const baseAt = "2026-08-24T08:00:00.000Z";

describe("F1C2B public Parent authentication transport", () => {
  it("returns the same accepted shape for known and unknown contacts without creating identity", async () => {
    const f = await fixture("privacy");
    const before = await identityCounts();
    const accessUsersBefore = await count("access_users");
    const known = await f.request("/v1/parent-auth/challenges", jsonPost({ identifierType: "PHONE", identifierValue: f.contact }));
    const unknown = await f.request("/v1/parent-auth/challenges", jsonPost({ identifierType: "PHONE", identifierValue: "+84999999999" }));
    const knownBody = await data<Record<string, unknown>>(known);
    const unknownBody = await data<Record<string, unknown>>(unknown);
    const originalContact = (await f.parents.listContacts(f.parent.id))[0]!;
    await f.parents.retireContact(f.context(), originalContact.id);
    const retired = await f.request("/v1/parent-auth/challenges", jsonPost({ identifierType: "PHONE", identifierValue: f.contact }));
    const inactiveContact = uniquePhone();
    await f.parents.addContact(f.context(), f.parent.id, { identifierType: "PHONE", value: inactiveContact });
    await f.parents.update(f.context(), f.parent.id, { displayName: f.parent.displayName, status: "INACTIVE", expectedVersion: 1 });
    const inactive = await f.request("/v1/parent-auth/challenges", jsonPost({ identifierType: "PHONE", identifierValue: inactiveContact }));
    const retiredBody = await data<Record<string, unknown>>(retired);
    const inactiveBody = await data<Record<string, unknown>>(inactive);
    expect([known.status, unknown.status]).toEqual([202, 202]);
    expect(Object.keys(knownBody).sort()).toEqual(["challengeId", "expiresAt"]);
    expect(Object.keys(unknownBody).sort()).toEqual(Object.keys(knownBody).sort());
    expect(Object.keys(retiredBody).sort()).toEqual(Object.keys(knownBody).sort());
    expect(Object.keys(inactiveBody).sort()).toEqual(Object.keys(knownBody).sort());
    expect(f.delivery.deliveries).toHaveLength(1);
    expect(await identityCounts()).toEqual(before);
    expect(await count("access_users")).toBe(accessUsersBefore);
  });

  it("strictly validates small bodies, supported fields, identifiers, challenge IDs, and six-digit OTPs", async () => {
    const f = await fixture("validation");
    const extra = await f.request("/v1/parent-auth/challenges", jsonPost({ identifierType: "PHONE", identifierValue: f.contact, parentId: f.parent.id }));
    const badType = await f.request("/v1/parent-auth/challenges", jsonPost({ identifierType: "ZALO", identifierValue: f.contact }));
    const tooLarge = await f.request("/v1/parent-auth/challenges", jsonPost({ identifierType: "PHONE", identifierValue: "x".repeat(5_000) }));
    const malformedId = await f.request("/v1/parent-auth/challenges/not-an-id/verify", jsonPost({ otp: "123456" }));
    const challenge = await start(f);
    const badOtp = await f.request(`/v1/parent-auth/challenges/${challenge}/verify`, jsonPost({ otp: "12345" }));
    expect([extra.status, badType.status, tooLarge.status, badOtp.status]).toEqual([400, 400, 400, 400]);
    expect(malformedId.status).toBe(404);
  });

  it("cannot select the local OTP adapter in production", async () => {
    const f = await fixture("production-disabled");
    const productionEnv = { DB: db, APP_ENV: "production" } satisfies Env;
    const context = createRequestContext("production");
    const request = new Request("https://core.test/v1/parent-auth/challenges", jsonPost({ identifierType: "PHONE", identifierValue: f.contact }));
    let response: Response;
    try { response = (await parentMemberAuth(request, productionEnv, context, f.dependencies))!; }
    catch (error) { response = toErrorResponse(error, context.requestId); }
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "PARENT_AUTH_DELIVERY_FAILED" } });
    expect(f.delivery.deliveries).toHaveLength(0);
  });

  it("returns a raw session token once and exposes no verifier or token hash", async () => {
    const f = await fixture("verify");
    const challengeId = await start(f);
    const wrong = await f.request(`/v1/parent-auth/challenges/${challengeId}/verify`, jsonPost({ otp: wrongOtp(f) }));
    const issued = await f.request(`/v1/parent-auth/challenges/${challengeId}/verify`, jsonPost({ otp: f.delivery.latest()!.otpCode }));
    const result = await data<{ token: string; tokenType: string; expiresAt: string }>(issued);
    expect(wrong.status).toBe(401);
    await expect(wrong.json()).resolves.toMatchObject({ error: { code: "PARENT_AUTH_CHALLENGE_INVALID" } });
    expect(issued.status).toBe(200);
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.tokenType).toBe("Bearer");
    expect(JSON.stringify(result)).not.toContain("token_hash");
    const stored = await db.prepare("SELECT token_hash FROM parent_auth_sessions WHERE parent_user_id=? ORDER BY created_at DESC LIMIT 1").bind(f.parent.id).first<{ token_hash: string }>();
    expect(stored?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored?.token_hash).not.toBe(result.token);
  });

  it("maps expired and unusable challenge failures to the same bounded consumer error", async () => {
    const f = await fixture("challenge-errors");
    const expired = await start(f);
    f.setAt("2026-08-24T08:10:00.000Z");
    const expiredResponse = await f.request(`/v1/parent-auth/challenges/${expired}/verify`, jsonPost({ otp: f.delivery.latest()!.otpCode }));
    f.setAt("2026-08-24T09:00:00.000Z");
    const superseded = await start(f);
    const oldOtp = f.delivery.latest()!.otpCode;
    await start(f);
    const unusableResponse = await f.request(`/v1/parent-auth/challenges/${superseded}/verify`, jsonPost({ otp: oldOtp }));
    expect([expiredResponse.status, unusableResponse.status]).toEqual([401, 401]);
    const errors = await Promise.all([expiredResponse.json(), unusableResponse.json()]);
    expect(errors[0]).toMatchObject({ error: { code: "PARENT_AUTH_CHALLENGE_INVALID", message: "Parent authentication challenge is invalid or unusable" } });
    expect(errors[1]).toMatchObject({ error: { code: "PARENT_AUTH_CHALLENGE_INVALID", message: "Parent authentication challenge is invalid or unusable" } });
  });
});

describe("F1C2B protected MEMBER transport", () => {
  it("resolves only a valid strict Bearer token and returns a minimal non-sliding session summary", async () => {
    const f = await fixture("session-summary", "Session Parent");
    const token = await login(f);
    const rowBefore = await db.prepare("SELECT expires_at,version FROM parent_auth_sessions WHERE parent_user_id=? ORDER BY created_at DESC LIMIT 1").bind(f.parent.id).first();
    const response = await f.request("/v1/member/session", bearer(token));
    const summary = await data<Record<string, unknown>>(response);
    expect(response.status).toBe(200);
    expect(summary).toMatchObject({ principalType: "PARENT_USER", parent: { id: f.parent.id, displayName: "Session Parent" } });
    expect(JSON.stringify(summary)).not.toContain(token);
    expect(JSON.stringify(summary)).not.toContain("tokenHash");
    expect(await db.prepare("SELECT expires_at,version FROM parent_auth_sessions WHERE parent_user_id=? ORDER BY created_at DESC LIMIT 1").bind(f.parent.id).first()).toEqual(rowBefore);

    const failures = await Promise.all([
      f.request("/v1/member/session"),
      f.request("/v1/member/session", { headers: { authorization: `bearer ${token}` } }),
      f.request("/v1/member/session", bearer("x".repeat(43))),
    ]);
    expect(failures.map(({ status }) => status)).toEqual([401, 401, 401]);
    const bodies = await Promise.all(failures.map((failure) => failure.json<{ error: { code: string; message: string } }>()));
    expect(new Set(bodies.map(({ error }) => `${error.code}:${error.message}`)).size).toBe(1);
  });

  it("logs out only the current session and maps revoked, expired, and unknown tokens identically", async () => {
    const f = await fixture("logout");
    const first = await login(f);
    f.setAt("2026-08-24T08:03:00.000Z");
    const second = await login(f);
    const logout = await f.request("/v1/member/session/logout", { method: "POST", headers: { authorization: `Bearer ${first}`, "idempotency-key": "logout-current" } });
    expect(logout.status).toBe(200);
    expect(await data(logout)).toEqual({ revoked: true });
    expect((await f.request("/v1/member/session", bearer(first))).status).toBe(401);
    expect((await f.request("/v1/member/session", bearer(second))).status).toBe(200);
    const arbitraryTarget = await f.request("/v1/member/session/logout", {
      method: "POST",
      headers: { authorization: `Bearer ${second}`, "idempotency-key": "arbitrary-target", "content-type": "application/json" },
      body: JSON.stringify({ sessionId: "00000000-0000-7000-8000-000000000000" }),
    });
    expect(arbitraryTarget.status).toBe(400);
    expect((await f.request("/v1/member/session", bearer(second))).status).toBe(200);

    const expiredFixture = await fixture("expired-session");
    const expired = await login(expiredFixture);
    expiredFixture.setAt("2026-11-22T08:01:00.000Z");
    const mapped = await Promise.all([
      f.request("/v1/member/session", bearer(first)),
      expiredFixture.request("/v1/member/session", bearer(expired)),
      f.request("/v1/member/session", bearer("y".repeat(43))),
    ]);
    const bodies = await Promise.all(mapped.map((response) => response.json<{ error: { code: string; message: string } }>()));
    expect(mapped.map(({ status }) => status)).toEqual([401, 401, 401]);
    expect(new Set(bodies.map(({ error }) => `${error.code}:${error.message}`)).size).toBe(1);
  });

  it("lists only current authorized Students and rechecks one requested Student for every operation", async () => {
    const f = await fixture("students");
    const otherParent = await f.parents.create(f.context(), { displayName: "Other Guardian" });
    const first = await f.studentsService.create(f.context(), student("First Student", 2018));
    const second = await f.studentsService.create(f.context(), student("Second Student", 2019));
    const unrelated = await f.studentsService.create(f.context(), student("Unrelated Student", 2020));
    const future = await f.studentsService.create(f.context(), student("Future Student", 2021));
    await f.guardians.create(f.context(), { studentId: first.id, parentUserId: f.parent.id, relationshipType: "PARENT", isPrimaryGuardian: true, effectiveFrom: "2026-01-01T00:00:00.000Z" });
    await f.guardians.create(f.context(), { studentId: first.id, parentUserId: otherParent.id, relationshipType: "GUARDIAN", isPrimaryGuardian: false, effectiveFrom: "2026-01-01T00:00:00.000Z" });
    await f.guardians.create(f.context(), { studentId: second.id, parentUserId: f.parent.id, relationshipType: "OTHER", isPrimaryGuardian: false, effectiveFrom: "2026-01-01T00:00:00.000Z", effectiveUntilExclusive: "2026-08-25T00:00:00.000Z" });
    await f.guardians.create(f.context(), { studentId: future.id, parentUserId: f.parent.id, relationshipType: "PARENT", isPrimaryGuardian: false, effectiveFrom: "2027-01-01T00:00:00.000Z" });
    const token = await login(f);
    const selector = await f.request("/v1/member/students", bearer(token));
    const selected = await data<Array<{ id: string; displayName: string }>>(selector);
    expect(selected).toEqual([
      { id: first.id, displayName: "First Student" },
      { id: second.id, displayName: "Second Student" },
    ]);
    expect((await f.request(`/v1/member/students/${first.id}`, bearer(token))).status).toBe(200);
    expect((await f.request(`/v1/member/students/${unrelated.id}`, bearer(token))).status).toBe(403);
    expect((await f.request(`/v1/member/students/${first.id}`)).status).toBe(401);

    const otherFixture = await fixtureForParent(f, otherParent.id);
    const otherToken = await login(otherFixture);
    expect((await otherFixture.request(`/v1/member/students/${first.id}`, bearer(otherToken))).status).toBe(200);
    f.setAt("2026-08-25T00:00:00.000Z");
    const afterEnd = await data<Array<{ id: string }>>(await f.request("/v1/member/students", bearer(token)));
    expect(afterEnd.map(({ id }) => id)).toEqual([first.id]);
  });

  it("keeps PUBLIC, MEMBER, BO, and TOS trust zones isolated with no Staff fallback or content routes", async () => {
    const f = await fixture("isolation");
    const token = await login(f);
    expect((await SELF.fetch("https://core.test/v1/open-studio/listings")).status).toBe(200);
    expect((await SELF.fetch("https://core.test/v1/member/session")).status).toBe(401);
    expect((await f.request("/v1/member/session", { headers: { authorization: `Bearer ${"z".repeat(43)}`, "cf-access-jwt-assertion": "staff-token" } })).status).toBe(401);
    for (const path of ["/v1/bo/context", "/v1/tos/sessions", "/v1/member-content", "/v1/member/passes", "/v1/member/open-studio/claims"]) {
      expect((await SELF.fetch(`https://core.test${path}`, bearer(token))).status).toBe(404);
    }
  });
});

interface Fixture {
  dependencies: ParentMemberAuthDependencies;
  delivery: LocalParentOtpDeliveryAdapter;
  parents: ParentUserService;
  studentsService: StudentProfileService;
  guardians: GuardianRelationshipService;
  parent: Awaited<ReturnType<ParentUserService["create"]>>;
  contact: string;
  setAt(value: string): void;
  context(): ReturnType<typeof createRequestContext>;
  request(path: string, init?: RequestInit): Promise<Response>;
}

async function fixture(seed: string, displayName = `Parent ${seed}`): Promise<Fixture> {
  let now = baseAt;
  const clock = () => new Date(now);
  const context = () => createRequestContext("development");
  const parents = new ParentUserService(db, clock);
  const contact = uniquePhone();
  const parent = await parents.create(context(), { displayName, contacts: [{ identifierType: "PHONE", value: contact, isPrimary: true }] });
  const delivery = new LocalParentOtpDeliveryAdapter("development");
  const dependencies = {
    auth: new ParentAuthService(db, delivery, clock),
    parents,
    students: new ParentStudentAccessService(db),
    clock,
  };
  const result: Fixture = {
    dependencies, delivery, parents,
    studentsService: new StudentProfileService(db, clock),
    guardians: new GuardianRelationshipService(db, clock),
    parent, contact,
    setAt: (value) => { now = value; },
    context,
    request: async (path, init) => transportRequest(path, dependencies, init),
  };
  return result;
}

async function fixtureForParent(source: Fixture, parentId: CanonicalId<"parent_user">): Promise<Fixture> {
  const contact = uniquePhone();
  await source.parents.addContact(source.context(), parentId, { identifierType: "PHONE", value: contact });
  const parent = await source.parents.get(parentId);
  if (!parent) throw new Error("Parent fixture is missing");
  const delivery = new LocalParentOtpDeliveryAdapter("development");
  const dependencies = { ...source.dependencies, auth: new ParentAuthService(db, delivery, source.dependencies.clock) };
  return { ...source, parent, contact, delivery, dependencies, request: async (path, init) => transportRequest(path, dependencies, init) };
}

async function transportRequest(path: string, dependencies: ParentMemberAuthDependencies, init: RequestInit = {}): Promise<Response> {
  const context = createRequestContext("development");
  try {
    return (await parentMemberAuth(new Request(`https://core.test${path}`, init), env, context, dependencies))
      ?? new Response(null, { status: 404 });
  } catch (error) { return toErrorResponse(error, context.requestId); }
}

async function start(f: Fixture): Promise<string> {
  const response = await f.request("/v1/parent-auth/challenges", jsonPost({ identifierType: "PHONE", identifierValue: f.contact }));
  return (await data<{ challengeId: string }>(response)).challengeId;
}

async function login(f: Fixture): Promise<string> {
  const challengeId = await start(f);
  const response = await f.request(`/v1/parent-auth/challenges/${challengeId}/verify`, jsonPost({ otp: f.delivery.latest()!.otpCode }));
  return (await data<{ token: string }>(response)).token;
}

function wrongOtp(f: Fixture): string { return f.delivery.latest()!.otpCode === "999999" ? "000000" : "999999"; }
function jsonPost(body: Record<string, unknown>): RequestInit { return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }; }
function bearer(token: string): RequestInit { return { headers: { authorization: `Bearer ${token}` } }; }
function student(displayName: string, birthYear: number) { return { displayName, birthYear, birthMonth: 1, birthDay: null, birthPrecision: "YEAR_MONTH" as const }; }

async function data<T = unknown>(response: Response): Promise<T> {
  const body = await response.json<{ data: T }>();
  return body.data;
}

let phoneSequence = 20_000_000;
function uniquePhone(): string { return `+849${phoneSequence++}`; }
async function count(table: string): Promise<number> { return Number((await db.prepare(`SELECT count(*) count FROM ${table}`).first<{ count: number }>())?.count ?? 0); }
async function identityCounts() { return { parents: await count("parent_users"), students: await count("student_profiles"), guardians: await count("guardian_relationships"), memberships: await count("house_memberships") }; }
