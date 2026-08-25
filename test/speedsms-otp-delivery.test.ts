import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createParentOtpDeliveryAdapter } from "../src/integrations/parent-otp/parent-otp-provider-composition";
import {
  SPEEDSMS_PARENT_OTP_SENDER,
  SPEEDSMS_PARENT_OTP_SMS_TYPE,
  SPEEDSMS_SMS_ENDPOINT,
  SpeedSmsOtpDeliveryAdapter,
  SpeedSmsOtpDeliveryError,
  type SpeedSmsProviderTelemetry,
} from "../src/integrations/speedsms/speedsms-otp-delivery-adapter";
import type { SpeedSmsTransportTelemetry } from "../src/integrations/speedsms/speedsms-http-transport";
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
    expect(endpoint).toBeInstanceOf(URL);
    if (!(endpoint instanceof URL)) throw new Error("expected URL request input");
    expect(endpoint.href).toBe(SPEEDSMS_SMS_ENDPOINT);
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
    const telemetry = vi.fn<(value: SpeedSmsProviderTelemetry) => void>();
    await expect(adapter(() => Promise.resolve(success({ invalidPhone: [LOCAL_PHONE] })), telemetry).deliver(delivery()))
      .rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    expect(telemetry).toHaveBeenCalledWith({
      stage: "RESPONSE_RECEIVED",
      httpStatus: 200,
      providerStatus: "success",
      providerCode: "00",
      transactionPresent: true,
      invalidPhoneContainsTarget: true,
    });
    await expect(adapter(() => Promise.resolve(response({ status: "success", code: "00", data: { invalidPhone: [] } }))).deliver(delivery()))
      .rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
  });

  it.each(["007", "008", "009", "101", "105", "110", "113", "300", "500"])("distinguishes safe provider rejection code %s", async (code) => {
    const telemetry = vi.fn<(value: SpeedSmsProviderTelemetry) => void>();
    const result = adapter(
      () => Promise.resolve(response({ status: "error", code, message: "provider detail must not escape" }, 400)),
      telemetry,
    );
    await expect(result.deliver(delivery())).rejects.toMatchObject({
      code: "PROVIDER_REJECTED",
      telemetry: {
        stage: "RESPONSE_RECEIVED",
        httpStatus: 400,
        providerStatus: "error",
        providerCode: code,
        transactionPresent: false,
        invalidPhoneContainsTarget: false,
      },
    });
    expect(telemetry).toHaveBeenCalledWith({
      stage: "RESPONSE_RECEIVED",
      httpStatus: 400,
      providerStatus: "error",
      providerCode: code,
      transactionPresent: false,
      invalidPhoneContainsTarget: false,
    });
  });

  it.each([
    ["bounded unknown code", "CUSTOM_42", "CUSTOM_42"],
    ["numeric code", 418, "418"],
    ["overlong code", "X".repeat(33), "UNKNOWN"],
    ["leading whitespace", " 101", "UNKNOWN"],
    ["trailing whitespace", "101 ", "UNKNOWN"],
    ["punctuation", "10.1", "UNKNOWN"],
  ])("normalizes %s safely", async (_label, code, expected) => {
    const telemetry = vi.fn<(value: SpeedSmsProviderTelemetry) => void>();
    await expect(adapter(
      () => Promise.resolve(response({ status: "error", code, message: "discard me" }, 400)),
      telemetry,
    ).deliver(delivery())).rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    expect(telemetry).toHaveBeenCalledWith({
      stage: "RESPONSE_RECEIVED",
      httpStatus: 400,
      providerStatus: "error",
      providerCode: expected,
      transactionPresent: false,
      invalidPhoneContainsTarget: false,
    });
    expect(JSON.stringify(telemetry.mock.calls)).not.toContain("discard me");
  });

  it("maps transport exceptions and timeouts to SEND_FAILED", async () => {
    const rejected = vi.fn<(value: SpeedSmsTransportTelemetry) => void>();
    await expect(adapter(
      () => Promise.reject(new TypeError("network contained sensitive detail")),
      undefined,
      rejected,
    ).deliver(delivery()))
      .rejects.toMatchObject({ code: "SEND_FAILED" });
    expect(rejected).toHaveBeenCalledWith({ stage: "FETCH_REJECTED", errorClass: "TYPE_ERROR", timeoutTriggered: false });
    const timedOut = vi.fn<(value: SpeedSmsTransportTelemetry) => void>();
    const timed = new SpeedSmsOtpDeliveryAdapter(config({ timeoutMs: 100 }), async (input, init) => {
      void input;
      await new Promise<void>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
      throw new Error("unreachable");
    }, undefined, timedOut);
    await expect(timed.deliver(delivery())).rejects.toMatchObject({ code: "SEND_FAILED" });
    expect(timedOut).toHaveBeenCalledWith({ stage: "FETCH_REJECTED", errorClass: "ABORT", timeoutTriggered: true });
  });

  it("distinguishes response receipt from a response-body stream failure", async () => {
    const transport = vi.fn<(value: SpeedSmsTransportTelemetry) => void>();
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new TypeError("body stream failed")); } });
    await expect(adapter(() => Promise.resolve(new Response(body, { status: 502 })), undefined, transport).deliver(delivery()))
      .rejects.toMatchObject({ code: "SEND_FAILED" });
    expect(transport).toHaveBeenCalledWith({ stage: "RESPONSE_RECEIVED", errorClass: "TYPE_ERROR", timeoutTriggered: false });
  });

  it.each([
    ["malformed JSON", "{"],
    ["non-JSON", "not json"],
  ])("fails closed for %s", async (_label, body) => {
    const telemetry = vi.fn<(value: SpeedSmsProviderTelemetry) => void>();
    await expect(adapter(() => Promise.resolve(new Response(body, { status: 200 })), telemetry).deliver(delivery()))
      .rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
    expect(telemetry).toHaveBeenCalledWith({
      stage: "RESPONSE_RECEIVED",
      httpStatus: 200,
      providerStatus: null,
      providerCode: "UNKNOWN",
      transactionPresent: false,
      invalidPhoneContainsTarget: false,
    });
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
    const telemetry = vi.fn<(value: SpeedSmsProviderTelemetry) => void>();
    let error: unknown;
    try {
      await adapter(
        () => Promise.resolve(response({
          status: "error",
          code: "500",
          message: `${ACCESS_TOKEN}:${OTP}:${LOCAL_PHONE}`,
          invalidPhone: [LOCAL_PHONE],
        })),
        telemetry,
      ).deliver(delivery());
    } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(SpeedSmsOtpDeliveryError);
    const serialized = JSON.stringify(error);
    expect(`${String(error)}${serialized}`).not.toContain(ACCESS_TOKEN);
    expect(`${String(error)}${serialized}`).not.toContain(OTP);
    expect(`${String(error)}${serialized}`).not.toContain(LOCAL_PHONE);
    expect(`${String(error)}${serialized}`).not.toContain("Basic");
    const diagnostic = JSON.stringify(telemetry.mock.calls);
    expect(diagnostic).toContain('"providerCode":"500"');
    expect(diagnostic).toContain('"invalidPhoneContainsTarget":true');
    expect(diagnostic).not.toContain(ACCESS_TOKEN);
    expect(diagnostic).not.toContain(OTP);
    expect(diagnostic).not.toContain(LOCAL_PHONE);
    expect(diagnostic).not.toContain("provider detail");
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

  it("logs only bounded safe telemetry for staging provider rejection", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const deliveryPort = createParentOtpDeliveryAdapter({
        db: {} as D1Database,
        context: createRequestContext("staging"),
        config: { provider: "speedsms", speedSmsAccessToken: ACCESS_TOKEN },
        fetcher: () => Promise.resolve(response({
          status: "error",
          code: "105",
          message: `${ACCESS_TOKEN}:${OTP}:${LOCAL_PHONE}`,
        }, 400)),
      });
      await expect(deliveryPort.deliver(delivery())).rejects.toMatchObject({ code: "PROVIDER_REJECTED" });
      expect(warning).toHaveBeenCalledWith("speedsms_parent_otp_delivery_rejected", {
        stage: "RESPONSE_RECEIVED",
        httpStatus: 400,
        providerStatus: "error",
        providerCode: "105",
        transactionPresent: false,
        invalidPhoneContainsTarget: false,
      });
      const logged = JSON.stringify(warning.mock.calls);
      expect(logged).not.toContain(ACCESS_TOKEN);
      expect(logged).not.toContain(OTP);
      expect(logged).not.toContain(LOCAL_PHONE);
    } finally { warning.mockRestore(); }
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

function adapter(
  fetcher: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  telemetry?: (value: SpeedSmsProviderTelemetry) => void,
  transportTelemetry?: (value: SpeedSmsTransportTelemetry) => void,
): SpeedSmsOtpDeliveryAdapter {
  return new SpeedSmsOtpDeliveryAdapter(config(), fetcher, telemetry, transportTelemetry);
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
