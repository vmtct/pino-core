import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createZaloParentOtpDeliveryAdapter, type ZaloParentOtpRuntimeConfig } from "../src/integrations/zalo-oa/zalo-parent-otp-composition";
import { ZaloOaRefreshClient, ZALO_OA_REFRESH_ENDPOINT } from "../src/integrations/zalo-oa/zalo-oa-refresh-client";
import { encodeBase64Url, ZaloOaTokenCipher } from "../src/integrations/zalo-oa/zalo-oa-token-crypto";
import { PINO_ZALO_OA_INTEGRATION_KEY, ZaloOaTokenService } from "../src/integrations/zalo-oa/zalo-oa-token-service";
import { ZaloOaTokenStore } from "../src/integrations/zalo-oa/zalo-oa-token-store";
import { ZALO_ZBS_TEMPLATE_ENDPOINT } from "../src/integrations/zalo-oa/zalo-template-otp-delivery-adapter";
import type { ParentOtpDelivery } from "../src/modules/identity/domain/parent-auth";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const NOW = "2026-08-24T10:00:00.000Z";
const ACCESS = "dummy-composition-access-token";
const REFRESH = "dummy-composition-refresh-token";
const NEW_ACCESS = "dummy-composition-replacement-access-token";
const NEW_REFRESH = "dummy-composition-replacement-refresh-token";
const OTP = "012345";
const KEY = encodeBase64Url(new Uint8Array(32).fill(17));
const context = createRequestContext("development");
type Scenario = "SUCCESS" | "NON_124" | "RECOVER_NUMBER" | "RECOVER_STRING" | "SECOND_124" | "SECOND_OTHER" | "PRE_DISPATCH" | "UNCERTAIN";

describe("provider-invalid recovery through actual production composition", () => {
  it("proves the complete bounded recovery call graph and negative branches", async () => {
    const store = new ZaloOaTokenStore(env.DB, PINO_ZALO_OA_INTEGRATION_KEY);
    const cipher = await ZaloOaTokenCipher.fromBase64UrlKey(KEY);
    await new ZaloOaTokenService(
      store,
      cipher,
      new ZaloOaRefreshClient({ appId: "123456", appSecret: "dummy-app-secret" }, () => Promise.reject(new Error("bootstrap refresh must not run"))),
      () => new Date(NOW),
    ).bootstrapInitial(context, {
      accessToken: ACCESS,
      refreshToken: REFRESH,
      accessExpiresAt: "2026-08-24T11:00:00.000Z",
    });

    const config: ZaloParentOtpRuntimeConfig = {
      appId: "123456",
      appSecret: "dummy-app-secret",
      tokenEncryptionKey: KEY,
      templateId: "627390",
    };
    let scenario: Scenario = "SUCCESS";
    let calls: string[] = [];
    let zbsBodies: string[] = [];
    const fetcher = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      calls.push(url);
      if (url === ZALO_OA_REFRESH_ENDPOINT) {
        return Promise.resolve(scenario === "UNCERTAIN" ? providerError(-1) : refreshSuccess());
      }
      if (url !== ZALO_ZBS_TEMPLATE_ENDPOINT) return Promise.reject(new Error("unexpected endpoint"));
      zbsBodies.push(requestBody(init));
      if (scenario === "SUCCESS") return Promise.resolve(success());
      if (scenario === "NON_124") return Promise.resolve(providerError(-115));
      if (scenario === "PRE_DISPATCH") {
        config.appId = "";
        return Promise.resolve(providerError(-124));
      }
      if (scenario === "RECOVER_STRING" && zbsBodies.length === 1) return Promise.resolve(providerError("-124"));
      if (zbsBodies.length === 1) return Promise.resolve(providerError(-124));
      if (scenario === "SECOND_124") return Promise.resolve(providerError(-124));
      if (scenario === "SECOND_OTHER") return Promise.resolve(providerError(-115));
      return Promise.resolve(success());
    };
    const adapter = () => createZaloParentOtpDeliveryAdapter({ db: env.DB, context, config, fetcher, clock: () => new Date(NOW) });
    const run = (next: Scenario) => {
      scenario = next;
      calls = [];
      zbsBodies = [];
      return adapter().deliver(delivery());
    };

    await run("SUCCESS");
    expect(calls).toEqual([ZALO_ZBS_TEMPLATE_ENDPOINT]);
    expect(await store.read()).toMatchObject({ status: "ACTIVE", tokenVersion: 1, refreshLeaseId: null });

    await expect(run("NON_124")).rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    expect(calls).toEqual([ZALO_ZBS_TEMPLATE_ENDPOINT]);
    expect(await store.read()).toMatchObject({ status: "ACTIVE", tokenVersion: 1, refreshLeaseId: null });

    await run("RECOVER_NUMBER");
    assertRecoverySequence(calls, zbsBodies);
    expect(await store.read()).toMatchObject({ status: "ACTIVE", tokenVersion: 2, refreshLeaseId: null });

    await run("RECOVER_STRING");
    assertRecoverySequence(calls, zbsBodies);
    expect(await store.read()).toMatchObject({ status: "ACTIVE", tokenVersion: 3, refreshLeaseId: null });

    await expect(run("SECOND_124")).rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    assertRecoverySequence(calls, zbsBodies);
    expect(await store.read()).toMatchObject({ status: "ACTIVE", tokenVersion: 4, refreshLeaseId: null });

    await expect(run("SECOND_OTHER")).rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    assertRecoverySequence(calls, zbsBodies);
    expect(await store.read()).toMatchObject({ status: "ACTIVE", tokenVersion: 5, refreshLeaseId: null });

    await expect(run("PRE_DISPATCH")).rejects.toMatchObject({ code: "TOKEN_UNAVAILABLE" });
    expect(calls).toEqual([ZALO_ZBS_TEMPLATE_ENDPOINT]);
    expect(await store.read()).toMatchObject({ status: "ACTIVE", tokenVersion: 5, refreshLeaseId: null });

    config.appId = "123456";
    await expect(run("UNCERTAIN")).rejects.toMatchObject({ code: "TOKEN_UNAVAILABLE" });
    expect(calls).toEqual([ZALO_ZBS_TEMPLATE_ENDPOINT, ZALO_OA_REFRESH_ENDPOINT]);
    expect(await store.read()).toMatchObject({ status: "REAUTH_REQUIRED", tokenVersion: 5, refreshLeaseId: null });

    const audits = await env.DB.prepare("SELECT action,payload_json FROM audit_events WHERE action LIKE 'integration.zalo_oa_%' ORDER BY occurred_at").all<{ action: string; payload_json: string }>();
    expect(audits.results.filter((event) => event.action === "integration.zalo_oa_token_refreshed")).toHaveLength(4);
    expect(audits.results.at(-1)?.action).toBe("integration.zalo_oa_reauth_required");
    const rendered = JSON.stringify(audits.results);
    for (const secret of [OTP, ACCESS, REFRESH, NEW_ACCESS, NEW_REFRESH, config.appSecret, KEY]) expect(rendered).not.toContain(secret);
  });
});

function assertRecoverySequence(calls: string[], zbsBodies: string[]): void {
  expect(calls).toEqual([ZALO_ZBS_TEMPLATE_ENDPOINT, ZALO_OA_REFRESH_ENDPOINT, ZALO_ZBS_TEMPLATE_ENDPOINT]);
  expect(zbsBodies).toHaveLength(2);
  expect(zbsBodies[1]).toBe(zbsBodies[0]);
}

function delivery(): ParentOtpDelivery {
  return {
    identifierType: "PHONE",
    destination: "+84912345678",
    otpCode: OTP,
    challengeId: createCanonicalId<"parent_auth_challenge">(Date.parse(NOW)),
    expiresAt: "2026-08-24T10:15:00.000Z",
  };
}

function success(): Response {
  return Response.json({
    error: 0,
    message: "Success",
    data: { msg_id: "opaque-message", sent_time: "1787546400000", sending_mode: "1", quota: { dailyQuota: "500", remainingQuota: "499" } },
  });
}

function providerError(error: number | string): Response {
  return Response.json({ error, message: "bounded provider rejection" });
}

function refreshSuccess(): Response {
  return Response.json({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_in: 90_000 });
}

function requestBody(init: RequestInit | undefined): string {
  if (typeof init?.body !== "string") throw new Error("expected string request body");
  return init.body;
}

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}
