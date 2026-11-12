import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import { ParentStudentAccessService } from "../src/modules/identity/application/parent-student-access-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import {
  PARENT_OTP_LIFETIME_MS, PARENT_SESSION_LIFETIME_MS,
  PINER_OTP_LIFETIME_MS, PINER_OTP_SESSION_LIFETIME_MS,
} from "../src/modules/identity/domain/parent-auth";
import { LocalParentOtpDeliveryAdapter } from "../src/modules/identity/infrastructure/otp/local-parent-otp-delivery-adapter";
import { toErrorResponse } from "../src/platform/errors/error-response";
import { parentMemberAuth, type ParentMemberAuthDependencies } from "../src/transport/http/routes/parent-member-auth";

const db = env.DB;
const START = "2026-08-24T10:00:00.000Z";
let phoneIndex = 25_100_000;
function uniquePhone() { return "+849" + String(phoneIndex++); }
function post(body: object): RequestInit {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}
function addTime(at: string, milliseconds: number): string {
  return new Date(Date.parse(at) + milliseconds).toISOString();
}
async function request(path: string, options: RequestInit = {}, deps?: ParentMemberAuthDependencies) {
  const context = createRequestContext("development");
  try {
    return (await parentMemberAuth(
      new Request("https://core.test" + path, options),
      { DB: db, APP_ENV: "development" },
      context,
      deps,
    )) ?? new Response(null, { status: 404 });
  } catch (error) {
    return toErrorResponse(error, context.requestId);
  }
}
async function setup(policy: "LEGACY" | "PINER_OTP", enabled: boolean) {
  let current = START;
  const clock = () => new Date(current);
  const parents = new ParentUserService(db, clock);
  const context = createRequestContext("development");
  const phone = uniquePhone();
  const parent = await parents.create(context, {
    displayName: "Synthetic Piner Parent",
    contacts: [{ identifierType: "PHONE", value: phone, isPrimary: true }],
  });
  const delivery = new LocalParentOtpDeliveryAdapter("development");
  const dependencies: ParentMemberAuthDependencies = {
    auth: new ParentAuthService(db, delivery, clock, policy),
    parents,
    students: new ParentStudentAccessService(db),
    clock,
    ...(enabled ? { pinerOtpEnabled: true } : {}),
  };
  return { parent, phone, delivery, dependencies, setAt(at: string) { current = at; } };
}

describe("PAP-1835 / PNR-IDENTITY — scoped Core OTP policy", () => {
  it("keeps both Piner OTP endpoints invisible without explicit member-boundary opt-in", async () => {
    const f = await setup("PINER_OTP", false);
    const path = "/v1/piner-auth/challenges";
    const standard = post({ identifierType: "PHONE", identifierValue: f.phone });
    expect((await request(path, standard)).status).toBe(404);
    expect((await request(path, standard, f.dependencies)).status).toBe(404);
    const legacyAuth = new ParentAuthService(db, f.delivery, f.dependencies.clock, "LEGACY");
    expect((await request(path, standard, { ...f.dependencies, auth: legacyAuth, pinerOtpEnabled: true })).status).toBe(404);
    expect((await request(path + "/0199f733-678a-7000-8000-000000000000/verify", post({ otp: "123456" }))).status).toBe(404);
    expect((await request("/v1/parent-auth/challenges", standard)).status).toBe(410);
    expect(f.delivery.deliveries).toHaveLength(0);
  });

  it("issues Piner challenges for 5 minutes and non-sliding sessions for 30 days", async () => {
    const f = await setup("PINER_OTP", true);
    const challengeResponse = await request("/v1/piner-auth/challenges", post({
      identifierType: "PHONE", identifierValue: f.phone,
    }), f.dependencies);
    expect(challengeResponse.status).toBe(202);
    const { data: challenge } = await challengeResponse.json<{
      data: { challengeId: string; expiresAt: string; developmentOtp?: string };
    }>();
    expect(challenge.expiresAt).toBe(addTime(START, PINER_OTP_LIFETIME_MS));
    expect(f.delivery.deliveries).toHaveLength(1);
    expect(challenge.developmentOtp).toMatch(/^\d{6}$/);
    const verification = await request(
      "/v1/piner-auth/challenges/" + challenge.challengeId + "/verify",
      post({ otp: f.delivery.latest()!.otpCode }),
      f.dependencies,
    );
    expect(verification.status).toBe(200);
    const { data: session } = await verification.json<{ data: { token: string; expiresAt: string } }>();
    expect(session.expiresAt).toBe(addTime(START, PINER_OTP_SESSION_LIFETIME_MS));
    expect((await request("/v1/piner-auth/challenges/" + challenge.challengeId + "/verify",
      post({ otp: f.delivery.latest()!.otpCode }), f.dependencies)).status).toBe(401);
    const bearer = { headers: { authorization: "Bearer " + session.token } };
    f.setAt(addTime(START, 29 * 86400_000));
    expect((await request("/v1/member/session", bearer, f.dependencies)).status).toBe(200);
    f.setAt(addTime(START, 30 * 86400_000));
    expect((await request("/v1/member/session", bearer, f.dependencies)).status).toBe(401);
  });

  it("refuses cross-policy OTP verification and preserves 15m/90d legacy policy", async () => {
    const f = await setup("LEGACY", false);
    const legacyPath = "/v1/parent-auth/challenges";
    const initial = await request(legacyPath, post({ identifierType: "PHONE", identifierValue: f.phone }), f.dependencies);
    expect(initial.status).toBe(202);
    const { data: challenge } = await initial.json<{ data: { challengeId: string; expiresAt: string } }>();
    expect(challenge.expiresAt).toBe(addTime(START, PARENT_OTP_LIFETIME_MS));
    const pinerAuth = new ParentAuthService(db, f.delivery, f.dependencies.clock, "PINER_OTP");
    const pinerDeps = { ...f.dependencies, auth: pinerAuth, pinerOtpEnabled: true as const };
    expect((await request("/v1/piner-auth/challenges/" + challenge.challengeId + "/verify",
      post({ otp: f.delivery.latest()!.otpCode }), pinerDeps)).status).toBe(401);
    const legacyResponse = await request(legacyPath + "/" + challenge.challengeId + "/verify",
      post({ otp: f.delivery.latest()!.otpCode }), f.dependencies);
    expect(legacyResponse.status).toBe(200);
    const { data: session } = await legacyResponse.json<{ data: { expiresAt: string } }>();
    expect(session.expiresAt).toBe(addTime(START, PARENT_SESSION_LIFETIME_MS));
  });

  it("returns neutral unknown-phone handles without account creation or OTP egress", async () => {
    const f = await setup("PINER_OTP", true);
    const countBefore = await db.prepare("SELECT count(*) AS n FROM parent_users").first<{ n: number }>();
    const response = await request("/v1/piner-auth/challenges", post({
      identifierType: "PHONE", identifierValue: uniquePhone(),
    }), f.dependencies);
    expect(response.status).toBe(202);
    const { data: handle } = await response.json<{ data: { challengeId: string; expiresAt: string } }>();
    expect(handle.expiresAt).toBe(addTime(START, PINER_OTP_LIFETIME_MS));
    expect(f.delivery.deliveries).toHaveLength(0);
    const countAfter = await db.prepare("SELECT count(*) AS n FROM parent_users").first<{ n: number }>();
    expect(countAfter?.n).toBe(countBefore?.n);
  });
});
