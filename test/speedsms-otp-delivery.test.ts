import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createParentOtpDeliveryAdapter } from "../src/integrations/parent-otp/parent-otp-provider-composition";
import {
  SPEEDSMS_PARENT_OTP_SENDER,
  SPEEDSMS_PARENT_OTP_SMS_TYPE,
  SPEEDSMS_SMS_ENDPOINT,
  SpeedSmsOtpDeliveryAdapter,
  SpeedSmsOtpDeliveryError,
} from "../src/integrations/speedsms/speedsms-otp-delivery-adapter";
import { ZaloTemplateOtpDeliveryAdapter } from "../src/integrations/zalo-oa/zalo-template-otp-delivery-adapter";
import type { ParentOtpDelivery } from "../src/modules/identity/domain/parent-auth";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

const ACCESS_TOKEN = "staging-speed-token-value";
const OTP = "123456";
const LOCAL_PHONE = "0989828299";

describe("SpeedSMS Parent OTP delivery", () => {
  it("uses the documented endpoint, Basic auth, type 4, empty sender, local VN phone, and bounded OTP content", async () => {
    const fetcher = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      () => Promise.resolve(success()),
    );
    await adapter(fetcher).deliver(delivery());

    expect(fetcher).toHaveBeenCalledOnce();
    const [endpoint, init] = fetcher.mock.calls[0]!;
    expect(endpoint).toBe(SPEEDSMS_SMS_ENDPOINT);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Basic ${btoa(`${ACCESS_TOKEN}:x`)}`);
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
    expect(typeof init?.body).toBe("string");
    if (typeof init?.body !== "string") throw new Error("expected JSON request body");
    expect(JSON.parse(init.body)).toEqual({
      to: [LOCAL_PHONE],
      content: "Ma xac thuc PINO cua ban la 123456. Ma co hieu luc trong 15 phut.",
      sms_type: 4,
      sender: "",
    });
  });

  it("accepts only the complete documented success shape", async () => {
    await expect(adapter(() => Promise.resolve(success())).deliver(delivery())).resolves.toBeUndefined();
    await expect(adapter(() => Promise.resolve(success({ invalidPhone: [LOCAL_PHONE] }))).deliver(delivery()))
      .rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    await expect(adapter(() => Promise.resolve(response({ status: "success", code: "00", data: { invalidPhone: [] } }))).deliver(delivery()))
      .rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
  });

  it.each(["300", "009"])("bounds known provider rejection code %s", async (code) => {
    const result = adapter(() => Promise.resolve(response({ status: "error", code, message: "provider detail must not escape" })));
    await expect(result.deliver(delivery())).rejects.toMatchObject({ code: "PROVIDER_REJECTED", providerCode: code });
    await expect(result.deliver(delivery())).rejects.not.toThrow("provider detail must not escape");
  });

  it("maps transport exceptions and timeouts to SEND_FAILED", async () => {
    await expect(adapter(() => Promise.reject(new Error("network contained sensitive detail"))).deliver(delivery()))
      .rejects.toMatchObject({ code: "SEND_FAILED" });
    const timed = new SpeedSmsOtpDeliveryAdapter(config({ timeoutMs: 100 }), async (input, init) => {
      void input;
      await new Promise<void>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
      throw new Error("unreachable");
    });
    await expect(timed.deliver(delivery())).rejects.toMatchObject({ code: "SEND_FAILED" });
  });

  it.each([
    ["malformed JSON", "{"],
    ["non-JSON", "not json"],
  ])("fails closed for %s", async (_label, body) => {
    await expect(adapter(() => Promise.resolve(new Response(body, { status: 200 }))).deliver(delivery()))
      .rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
  });

  it("rejects unsupported channels locally without network", async () => {
    const fetcher = vi.fn(() => Promise.resolve(success()));
    await expect(adapter(fetcher).deliver({ ...delivery(), identifierType: "EMAIL" }))
      .rejects.toMatchObject({ code: "UNSUPPORTED_CHANNEL" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects missing or invalid provider configuration locally", async () => {
    const fetcher = vi.fn(() => Promise.resolve(success()));
    await expect(new SpeedSmsOtpDeliveryAdapter(config({ accessToken: undefined }), fetcher).deliver(delivery()))
      .rejects.toMatchObject({ code: "TOKEN_UNAVAILABLE" });
    await expect(new SpeedSmsOtpDeliveryAdapter(config({ smsType: 2 }), fetcher).deliver(delivery()))
      .rejects.toMatchObject({ code: "CONFIGURATION_INVALID" });
    await expect(new SpeedSmsOtpDeliveryAdapter(config({ sender: "PINO" }), fetcher).deliver(delivery()))
      .rejects.toMatchObject({ code: "CONFIGURATION_INVALID" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects invalid OTP and non-VN destinations locally", async () => {
    const fetcher = vi.fn(() => Promise.resolve(success()));
    await expect(adapter(fetcher).deliver({ ...delivery(), otpCode: "12345" }))
      .rejects.toMatchObject({ code: "CONFIGURATION_INVALID" });
    await expect(adapter(fetcher).deliver({ ...delivery(), destination: "+12025550123" }))
      .rejects.toMatchObject({ code: "CONFIGURATION_INVALID" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never exposes the token, OTP, full phone, authorization value, or provider body in errors", async () => {
    let error: unknown;
    try {
      await adapter(() => Promise.resolve(response({ status: "error", code: "500", message: `${ACCESS_TOKEN}:${OTP}:${LOCAL_PHONE}` }))).deliver(delivery());
    } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(SpeedSmsOtpDeliveryError);
    const serialized = JSON.stringify(error);
    expect(`${String(error)}${serialized}`).not.toContain(ACCESS_TOKEN);
    expect(`${String(error)}${serialized}`).not.toContain(OTP);
    expect(`${String(error)}${serialized}`).not.toContain(LOCAL_PHONE);
    expect(`${String(error)}${serialized}`).not.toContain("Basic");
  });
});

describe("Parent OTP provider composition", () => {
  it("selects SpeedSMS without consulting Zalo OA state", async () => {
    const fetcher = vi.fn(() => Promise.resolve(success()));
    const deliveryPort = createParentOtpDeliveryAdapter({
      db: {} as D1Database,
      context: createRequestContext("staging"),
      config: { provider: "speedsms", speedSmsAccessToken: ACCESS_TOKEN },
      fetcher,
    });
    expect(deliveryPort).toBeInstanceOf(SpeedSmsOtpDeliveryAdapter);
    await expect(deliveryPort.deliver(delivery())).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("retains Zalo as a supported provider", () => {
    const deliveryPort = createParentOtpDeliveryAdapter({
      db: {} as D1Database,
      context: createRequestContext("production"),
      config: { provider: "zalo", appId: "123", appSecret: "secret", tokenEncryptionKey: "key", templateId: "627390" },
    });
    expect(deliveryPort).toBeInstanceOf(ZaloTemplateOtpDeliveryAdapter);
  });

  it("denies unknown or missing providers at the delivery boundary", async () => {
    const deliveryPort = createParentOtpDeliveryAdapter({
      db: {} as D1Database,
      context: createRequestContext("staging"),
      config: { provider: "other" },
    });
    await expect(deliveryPort.deliver(delivery())).rejects.toThrow("Parent OTP provider configuration is unavailable");
  });
});

function adapter(fetcher: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>): SpeedSmsOtpDeliveryAdapter {
  return new SpeedSmsOtpDeliveryAdapter(config(), fetcher);
}

function config(overrides: Partial<ConstructorParameters<typeof SpeedSmsOtpDeliveryAdapter>[0]> = {}) {
  return {
    accessToken: ACCESS_TOKEN,
    smsType: SPEEDSMS_PARENT_OTP_SMS_TYPE,
    sender: SPEEDSMS_PARENT_OTP_SENDER,
    ...overrides,
  };
}

function delivery(): ParentOtpDelivery {
  return {
    identifierType: "PHONE",
    destination: "+84989828299",
    otpCode: OTP,
    challengeId: parseCanonicalId("01a033df-96c6-7000-8000-000000000001"),
    expiresAt: "2026-08-24T16:00:00.000Z",
  };
}

function success(overrides: Record<string, unknown> = {}): Response {
  return response({ status: "success", code: "00", data: { tranId: 123, totalSMS: 1, totalPrice: 750, invalidPhone: [], ...overrides } });
}

function response(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}
