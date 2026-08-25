import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createZaloParentOtpDeliveryAdapter } from "../src/integrations/zalo-oa/zalo-parent-otp-composition";
import { ZaloOaRefreshClient } from "../src/integrations/zalo-oa/zalo-oa-refresh-client";
import { encodeBase64Url, ZaloOaTokenCipher } from "../src/integrations/zalo-oa/zalo-oa-token-crypto";
import { ZaloOaTokenError } from "../src/integrations/zalo-oa/zalo-oa-token-errors";
import { PINO_ZALO_OA_INTEGRATION_KEY, ZaloOaTokenService } from "../src/integrations/zalo-oa/zalo-oa-token-service";
import { ZaloOaTokenStore } from "../src/integrations/zalo-oa/zalo-oa-token-store";
import {
  APPROVED_ZALO_PARENT_OTP_TEMPLATE_ID,
  ZALO_ZBS_TEMPLATE_ENDPOINT,
  ZaloTemplateOtpDeliveryAdapter,
} from "../src/integrations/zalo-oa/zalo-template-otp-delivery-adapter";
import { ParentAuthService } from "../src/modules/identity/application/parent-auth-service";
import { ParentStudentAccessService } from "../src/modules/identity/application/parent-student-access-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import type { ParentOtpDelivery } from "../src/modules/identity/domain/parent-auth";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { parentMemberAuth } from "../src/transport/http/routes/parent-member-auth";

const NOW = "2026-08-24T10:00:00.000Z";
const PHONE = "+84912345678";
const OTP = "012345";
const ACCESS_TOKEN = "dummy-zalo-access-token";
const REPLACEMENT_ACCESS_TOKEN = "dummy-zalo-access-token-replacement";
const APP_SECRET = "dummy-zalo-app-secret";
const ENCRYPTION_KEY = encodeBase64Url(new Uint8Array(32).fill(11));
const context = createRequestContext("development");
type TestFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

describe("F1C2Z1 Zalo Template OTP delivery adapter", () => {
  it("maps the approved template exactly and formats canonical Vietnamese E.164 without extra data", async () => {
    const authority = authorityWith();
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(success()));
    const adapter = new ZaloTemplateOtpDeliveryAdapter(
      authority,
      context,
      { templateId: APPROVED_ZALO_PARENT_OTP_TEMPLATE_ID },
      fetcher,
      () => new Date(NOW),
      () => "abcdefabcdefabcdefabcdefabcdefab",
    );

    await adapter.deliver(delivery());

    expect(authority.getValidZaloOaAccessToken).toHaveBeenCalledOnce();
    expect(authority.getValidZaloOaAccessToken).toHaveBeenCalledWith(context, NOW);
    expect(authority.refreshAfterProviderTokenRejection).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(ZALO_ZBS_TEMPLATE_ENDPOINT);
    expect(init?.method).toBe("POST");
    const headers = new Headers(init?.headers);
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("access_token")).toBe(ACCESS_TOKEN);
    const body = JSON.parse(requestBody(init)) as Record<string, unknown>;
    expect(body).toEqual({
      phone: "84912345678",
      template_id: "627390",
      template_data: { otp: OTP },
      tracking_id: "abcdefabcdefabcdefabcdefabcdefab",
    });
    expect(Object.keys(body).sort()).toEqual(["phone", "template_data", "template_id", "tracking_id"]);
    expect(JSON.stringify(body)).not.toMatch(/expiry|parent|student|membership|challenge/i);
    expect(String(body.tracking_id)).not.toContain(OTP);
    expect(String(body.tracking_id)).not.toContain("84912345678");
  });

  it("supports PHONE only and rejects EMAIL before token resolution or provider I/O", async () => {
    const authority = authorityWith();
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(success()));
    const adapter = new ZaloTemplateOtpDeliveryAdapter(authority, context, { templateId: "627390" }, fetcher);
    await expect(adapter.deliver({ ...delivery(), identifierType: "EMAIL", destination: "parent@example.com" }))
      .rejects.toMatchObject({ code: "UNSUPPORTED_CHANNEL" });
    expect(authority.getValidZaloOaAccessToken).not.toHaveBeenCalled();
    expect(authority.refreshAfterProviderTokenRejection).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("requires the approved template configuration and exact six-digit PINO OTP", async () => {
    const authority = authorityWith();
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(success()));
    await expect(new ZaloTemplateOtpDeliveryAdapter(authority, context, { templateId: "999999" }, fetcher).deliver(delivery()))
      .rejects.toMatchObject({ code: "CONFIGURATION_INVALID" });
    await expect(new ZaloTemplateOtpDeliveryAdapter(authority, context, { templateId: "627390" }, fetcher).deliver({ ...delivery(), otpCode: "1234567" }))
      .rejects.toMatchObject({ code: "CONFIGURATION_INVALID" });
    expect(authority.getValidZaloOaAccessToken).not.toHaveBeenCalled();
    expect(authority.refreshAfterProviderTokenRejection).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["provider business error", new Response(JSON.stringify({ error: -1, message: "rejected" }), { status: 200 })],
    ["non-success HTTP", new Response(JSON.stringify({ error: -1, message: "rejected" }), { status: 429 })],
    ["malformed response", new Response("not-json", { status: 200 })],
    ["incomplete apparent success", new Response(JSON.stringify({ error: 0, message: "Success", data: { msg_id: "one" } }), { status: 200 })],
  ])("fails closed for %s", async (_label, response) => {
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(response));
    const authority = authorityWith();
    const adapter = adapterWith(fetcher, undefined, authority);
    await expect(adapter.deliver(delivery())).rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(authority.refreshAfterProviderTokenRejection).not.toHaveBeenCalled();
  });

  it.each([[-124], ["-124"]])("forces one refresh and resends the same logical delivery once after provider code %s", async (providerCode) => {
    const authority = authorityWith();
    const responses = [providerError(providerCode), success()];
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(responses.shift()!));
    await adapterWith(fetcher, undefined, authority).deliver(delivery());
    expect(authority.refreshAfterProviderTokenRejection).toHaveBeenCalledOnce();
    expect(authority.refreshAfterProviderTokenRejection).toHaveBeenCalledWith(context, NOW);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get("access_token")).toBe(ACCESS_TOKEN);
    expect(new Headers(fetcher.mock.calls[1]![1]?.headers).get("access_token")).toBe(REPLACEMENT_ACCESS_TOKEN);
    expect(requestBody(fetcher.mock.calls[1]![1])).toBe(requestBody(fetcher.mock.calls[0]![1]));
  });

  it.each([[" -124"], ["-124 "], [-124.5], ["-0124"]])("does not broaden token recovery to non-exact provider code %s", async (providerCode) => {
    const authority = authorityWith();
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(providerError(providerCode)));
    await expect(adapterWith(fetcher, undefined, authority).deliver(delivery()))
      .rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    expect(authority.refreshAfterProviderTokenRejection).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([
    ["a second -124", providerError(-124)],
    ["another provider rejection", providerError(-115)],
  ])("does not refresh or resend again after %s", async (_label, secondResponse) => {
    const authority = authorityWith();
    const responses = [providerError(-124), secondResponse];
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(responses.shift()!));
    await expect(adapterWith(fetcher, undefined, authority).deliver(delivery()))
      .rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    expect(authority.refreshAfterProviderTokenRejection).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not retry a dispatched network failure", async () => {
    const authority = authorityWith();
    const fetcher = vi.fn<TestFetcher>(() => Promise.reject(new Error("dummy network detail")));
    await expect(adapterWith(fetcher, undefined, authority).deliver(delivery())).rejects.toMatchObject({ code: "SEND_FAILED" });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(authority.refreshAfterProviderTokenRejection).not.toHaveBeenCalled();
  });

  it.each([
    ["pre-dispatch failure", new ZaloOaTokenError("ZALO_OA_PRE_DISPATCH_FAILURE")],
    ["uncertain refresh outcome", new ZaloOaTokenError("ZALO_OA_REFRESH_OUTCOME_UNCERTAIN")],
  ])("does not resend when forced refresh has a %s", async (_label, refreshError) => {
    const authority = authorityWith(() => Promise.reject(refreshError));
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(providerError(-124)));
    await expect(adapterWith(fetcher, undefined, authority).deliver(delivery()))
      .rejects.toMatchObject({ code: "TOKEN_UNAVAILABLE" });
    expect(authority.refreshAfterProviderTokenRejection).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("bounds timeout through response acknowledgement and makes exactly one attempt", async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn<TestFetcher>((input, init) => {
        void input;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      });
      const pending = adapterWith(fetcher, 100).deliver(delivery());
      const rejected = expect(pending).rejects.toMatchObject({ code: "SEND_FAILED" });
      await vi.advanceTimersByTimeAsync(101);
      await rejected;
      expect(fetcher).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("does not send when the canonical token authority requires reauthorization", async () => {
    const authority = {
      getValidZaloOaAccessToken: vi.fn(() => Promise.reject(new ZaloOaTokenError("ZALO_OA_REAUTH_REQUIRED"))),
      refreshAfterProviderTokenRejection: vi.fn(() => Promise.resolve(REPLACEMENT_ACCESS_TOKEN)),
    };
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(success()));
    const adapter = new ZaloTemplateOtpDeliveryAdapter(authority, context, { templateId: "627390" }, fetcher);
    await expect(adapter.deliver(delivery())).rejects.toMatchObject({ code: "TOKEN_UNAVAILABLE" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(authority.refreshAfterProviderTokenRejection).not.toHaveBeenCalled();
  });

  it("composes through the existing encrypted ZaloOaTokenService without refresh when the token is current", async () => {
    const cipher = await ZaloOaTokenCipher.fromBase64UrlKey(ENCRYPTION_KEY);
    const store = new ZaloOaTokenStore(env.DB, PINO_ZALO_OA_INTEGRATION_KEY);
    const bootstrap = new ZaloOaTokenService(store, cipher, new ZaloOaRefreshClient({ appId: "123456", appSecret: APP_SECRET }, () => Promise.reject(new Error("refresh must not run"))), () => new Date(NOW));
    await bootstrap.bootstrapInitial(context, {
      accessToken: ACCESS_TOKEN,
      refreshToken: "dummy-zalo-refresh-token",
      accessExpiresAt: "2026-08-24T11:00:00.000Z",
    });
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(success()));
    const adapter = createZaloParentOtpDeliveryAdapter({
      db: env.DB,
      context,
      config: { appId: "123456", appSecret: APP_SECRET, tokenEncryptionKey: ENCRYPTION_KEY, templateId: "627390" },
      fetcher,
      clock: () => new Date(NOW),
    });
    await adapter.deliver(delivery());
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]![0]).toBe(ZALO_ZBS_TEMPLATE_ENDPOINT);
    expect(new Headers(fetcher.mock.calls[0]![1]?.headers).get("access_token")).toBe(ACCESS_TOKEN);
  });

  it("keeps thrown and public failure text free of OTP, phone, tokens, and secrets", async () => {
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(new Response(JSON.stringify({ error: -1, message: `rejected ${OTP} ${ACCESS_TOKEN}` }))));
    let error: unknown;
    try { await adapterWith(fetcher).deliver(delivery()); }
    catch (cause) { error = cause; }
    const rendered = error instanceof Error ? `${error.name}:${error.message}` : String(error);
    for (const secret of [OTP, PHONE, ACCESS_TOKEN, APP_SECRET, ENCRYPTION_KEY]) expect(rendered).not.toContain(secret);
  });
});

describe("F1C2Z1 Parent Auth integration", () => {
  it("delivers the exact generated OTP once, verifies it, and issues a working MEMBER Bearer", async () => {
    const clock = () => new Date(NOW);
    const parents = new ParentUserService(env.DB, clock);
    const parent = await parents.create(context, { displayName: "Zalo Parent", contacts: [{ identifierType: "PHONE", value: uniquePhone(), isPrimary: true }] });
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(success()));
    const adapter = adapterWith(fetcher);
    const auth = new ParentAuthService(env.DB, adapter, clock);
    const contact = (await parents.listContacts(parent.id))[0]!;
    const challenge = await auth.startParentAuthChallenge(context, { identifierType: "PHONE", contactValue: contact.normalizedValue, effectiveAt: NOW });
    expect(challenge.expiresAt).toBe("2026-08-24T10:15:00.000Z");
    expect(fetcher).toHaveBeenCalledOnce();
    const sent = JSON.parse(requestBody(fetcher.mock.calls[0]![1])) as { template_data: { otp: string } };
    expect(sent.template_data.otp).toMatch(/^\d{6}$/);
    const issued = await auth.verifyParentAuthChallenge(context, { challengeId: challenge.challengeId, otpCode: sent.template_data.otp, effectiveAt: "2026-08-24T10:01:00.000Z" });
    const dependencies = { auth, parents, students: new ParentStudentAccessService(env.DB), clock };
    const member = await parentMemberAuth(new Request("https://core.test/v1/member/session", { headers: { authorization: `Bearer ${issued.token}` } }), env, context, dependencies);
    expect(member?.status).toBe(200);
    await expect(member?.json()).resolves.toMatchObject({ data: { principalType: "PARENT_USER", parent: { id: parent.id } } });
  });

  it("cancels a challenge after provider failure and never permits verification or a Session", async () => {
    const clock = () => new Date(NOW);
    const parents = new ParentUserService(env.DB, clock);
    const parent = await parents.create(context, { displayName: "Failed Zalo Parent", contacts: [{ identifierType: "PHONE", value: uniquePhone(), isPrimary: true }] });
    const contact = (await parents.listContacts(parent.id))[0]!;
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(new Response(JSON.stringify({ error: -1, message: "rejected" }))));
    const auth = new ParentAuthService(env.DB, adapterWith(fetcher), clock);
    await expect(auth.startParentAuthChallenge(context, { identifierType: "PHONE", contactValue: contact.normalizedValue, effectiveAt: NOW }))
      .rejects.toMatchObject({ code: "PARENT_AUTH_DELIVERY_FAILED", message: "Parent authentication delivery is unavailable" });
    expect(fetcher).toHaveBeenCalledOnce();
    const row = await env.DB.prepare("SELECT id,cancelled_at,cancellation_reason FROM parent_auth_challenges WHERE parent_user_id=? ORDER BY created_at DESC LIMIT 1")
      .bind(parent.id).first<{ id: string; cancelled_at: string | null; cancellation_reason: string | null }>();
    expect(row).toMatchObject({ cancelled_at: NOW, cancellation_reason: "DELIVERY_FAILED" });
    await expect(auth.verifyParentAuthChallenge(context, { challengeId: row!.id as never, otpCode: OTP, effectiveAt: NOW }))
      .rejects.toMatchObject({ code: "PARENT_AUTH_CHALLENGE_INVALID" });
    expect(await env.DB.prepare("SELECT count(*) count FROM parent_auth_sessions WHERE parent_user_id=?").bind(parent.id).first()).toEqual({ count: 0 });
  });

  it("sends at most once per issuance while a separate challenge supersedes and sends once anew", async () => {
    const clock = () => new Date(NOW);
    const parents = new ParentUserService(env.DB, clock);
    const parent = await parents.create(context, { displayName: "Retry Boundary Parent", contacts: [{ identifierType: "PHONE", value: uniquePhone(), isPrimary: true }] });
    const contact = (await parents.listContacts(parent.id))[0]!;
    const fetcher = vi.fn<TestFetcher>(() => Promise.resolve(success()));
    const auth = new ParentAuthService(env.DB, adapterWith(fetcher), clock);
    const first = await auth.startParentAuthChallenge(context, { identifierType: "PHONE", contactValue: contact.normalizedValue, effectiveAt: NOW });
    await auth.startParentAuthChallenge(context, { identifierType: "PHONE", contactValue: contact.normalizedValue, effectiveAt: "2026-08-24T10:01:00.000Z" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await env.DB.prepare("SELECT cancellation_reason FROM parent_auth_challenges WHERE id=?").bind(first.challengeId).first())
      .toEqual({ cancellation_reason: "SUPERSEDED" });
  });
});

function adapterWith(
  fetcher: typeof fetch,
  timeoutMs?: number,
  authority = authorityWith(),
): ZaloTemplateOtpDeliveryAdapter {
  return new ZaloTemplateOtpDeliveryAdapter(
    authority,
    context,
    { templateId: "627390", ...(timeoutMs === undefined ? {} : { timeoutMs }) },
    fetcher,
    () => new Date(NOW),
    () => "abcdefabcdefabcdefabcdefabcdefab",
  );
}

function authorityWith(
  refresh: () => Promise<string> = () => Promise.resolve(REPLACEMENT_ACCESS_TOKEN),
) {
  return {
    getValidZaloOaAccessToken: vi.fn(() => Promise.resolve(ACCESS_TOKEN)),
    refreshAfterProviderTokenRejection: vi.fn(refresh),
  };
}

function delivery(): ParentOtpDelivery {
  return {
    identifierType: "PHONE",
    destination: PHONE,
    otpCode: OTP,
    challengeId: createCanonicalId<"parent_auth_challenge">(Date.parse(NOW)),
    expiresAt: "2026-08-24T10:15:00.000Z",
  };
}

function success(): Response {
  return Response.json({
    error: 0,
    message: "Success",
    data: { msg_id: "opaque-zalo-message", sent_time: "1787546400000", sending_mode: "1", quota: { dailyQuota: "500", remainingQuota: "499" } },
  });
}

function providerError(error: number | string): Response {
  return Response.json({ error, message: "bounded provider rejection" });
}


function requestBody(init: RequestInit | undefined): string {
  if (typeof init?.body !== "string") throw new Error("expected string request body");
  return init.body;
}

let phoneSequence = 41_000_000;
function uniquePhone(): string { return `+849${phoneSequence++}`; }
