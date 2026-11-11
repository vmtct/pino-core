import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { parentMemberAuth, pinerPrivateIngressAllowed } from "../src/transport/http/routes/parent-member-auth";

const URL = "https://core-staging.internal/v1/piner-auth/challenges";
const KEY = "synthetic-pap1845-32-byte-service-secret-only-in-tests";
const fakeRequest = (key?: string) => new Request(URL, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    ...(key === undefined ? {} : { "x-piner-core-service-key": key }),
  },
  body: JSON.stringify({ identifierType: "PHONE", identifierValue: "+84901234567" }),
});
const config = (overrides: object = {}) => ({
  DB: env.DB,
  APP_ENV: "staging" as const,
  PINER_OTP_PRIVATE_STAGING_ENABLED: "true",
  PINER_AUTH_CORE_SERVICE_KEY: KEY,
  ...overrides,
});

describe("PAP-1845 / PNR-IDENTITY — private Piner Core ingress", () => {
  it("rejects missing or incorrect service credentials", async () => {
    expect(await pinerPrivateIngressAllowed(fakeRequest(), config())).toBe(false);
    expect(await pinerPrivateIngressAllowed(fakeRequest("wrong"), config())).toBe(false);
    expect(await pinerPrivateIngressAllowed(fakeRequest(KEY + "x"), config())).toBe(false);
    expect(await pinerPrivateIngressAllowed(fakeRequest(KEY.slice(0, -1) + "z"), config())).toBe(false);
  });

  it("fails closed outside dedicated Staging and with any missing flag or secret", async () => {
    expect(await pinerPrivateIngressAllowed(fakeRequest(KEY), config({ APP_ENV: "development" }))).toBe(false);
    expect(await pinerPrivateIngressAllowed(fakeRequest(KEY), config({ APP_ENV: "production" }))).toBe(false);
    expect(await pinerPrivateIngressAllowed(fakeRequest(KEY), config({ PINER_OTP_PRIVATE_STAGING_ENABLED: "false" }))).toBe(false);
    expect(await pinerPrivateIngressAllowed(fakeRequest(KEY), config({ PINER_AUTH_CORE_SERVICE_KEY: undefined }))).toBe(false);
    expect(await pinerPrivateIngressAllowed(fakeRequest("short"), config({ PINER_AUTH_CORE_SERVICE_KEY: "short" }))).toBe(false);
    expect(await pinerPrivateIngressAllowed(fakeRequest(KEY), config({ PINER_AUTH_CORE_SERVICE_KEY: KEY.slice(0, 31) }))).toBe(false);
  });

  it("accepts only the correct staging service-to-service key, not an anonymous request", async () => {
    expect(await pinerPrivateIngressAllowed(fakeRequest(KEY), config())).toBe(true);
    const withoutKey = await parentMemberAuth(fakeRequest(), config(), createRequestContext("staging"));
    expect(withoutKey).toBeNull();
    const withWrongKey = await parentMemberAuth(fakeRequest("wrong"), config(), createRequestContext("staging"));
    expect(withWrongKey).toBeNull();
  });

  it("keeps the private challenge completely invisible in Production even with a leaked test key", async () => {
    const prod = await parentMemberAuth(fakeRequest(KEY), config({ APP_ENV: "production" }), createRequestContext("production"));
    expect(prod).toBeNull();
  });

  it("keeps shared Staging egress fail-closed without an independent G4 send gate", async () => {
    const request = fakeRequest(KEY);
    const response = await parentMemberAuth(request, config(), createRequestContext("staging"));
    expect(response?.status).toBe(202); // neutral synthetic unknown-phone handle, no send
    const body = await response!.json<{ data: { challengeId: string; expiresAt: string } }>();
    expect(body.data.challengeId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.data.expiresAt).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain("otpCode");
  });
});
