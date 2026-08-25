import type { RequestContext } from "../../app/request-context";
import type { ParentOtpDeliveryPort } from "../../modules/identity/application/parent-otp-delivery-port";
import type { ParentOtpDelivery } from "../../modules/identity/domain/parent-auth";

export const ZALO_ZBS_TEMPLATE_ENDPOINT = "https://business.openapi.zalo.me/message/template";
export const APPROVED_ZALO_PARENT_OTP_TEMPLATE_ID = "627390";
export const ZALO_ZBS_SEND_TIMEOUT_MS = 8_000;

export interface ZaloOaAccessTokenAuthority {
  getValidZaloOaAccessToken(context: RequestContext, effectiveAt: string): Promise<string>;
  refreshAfterProviderTokenRejection(context: RequestContext, effectiveAt: string): Promise<string>;
}

export type ZaloTemplateOtpDeliveryErrorCode =
  | "UNSUPPORTED_CHANNEL"
  | "CONFIGURATION_INVALID"
  | "TOKEN_UNAVAILABLE"
  | "SEND_FAILED"
  | "PROVIDER_REJECTED";

export class ZaloTemplateOtpDeliveryError extends Error {
  constructor(readonly code: ZaloTemplateOtpDeliveryErrorCode) {
    super(code === "UNSUPPORTED_CHANNEL"
      ? "Zalo template OTP delivery does not support this channel"
      : "Zalo template OTP delivery failed");
    this.name = "ZaloTemplateOtpDeliveryError";
  }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class ZaloTemplateOtpDeliveryAdapter implements ParentOtpDeliveryPort {
  constructor(
    private readonly accessTokens: ZaloOaAccessTokenAuthority,
    private readonly context: RequestContext,
    private readonly config: { templateId: string | undefined; timeoutMs?: number },
    private readonly fetcher: Fetcher = fetch,
    private readonly clock: () => Date = () => new Date(),
    private readonly trackingId: () => string = opaqueTrackingId,
  ) {}

  async deliver(input: ParentOtpDelivery): Promise<void> {
    if (input.identifierType !== "PHONE") fail("UNSUPPORTED_CHANNEL");
    const templateId = approvedTemplateId(this.config.templateId);
    const timeoutMs = boundedTimeout(this.config.timeoutMs);
    const phone = providerPhone(input.destination);
    if (!/^\d{6}$/.test(input.otpCode)) fail("CONFIGURATION_INVALID");
    const trackingId = safeTrackingId(this.trackingId(), input.otpCode, phone);

    let accessToken: string;
    try {
      accessToken = await this.accessTokens.getValidZaloOaAccessToken(this.context, this.clock().toISOString());
    } catch {
      fail("TOKEN_UNAVAILABLE");
    }
    if (!validCredential(accessToken)) fail("TOKEN_UNAVAILABLE");

    const first = await this.sendOnce(accessToken, phone, templateId, input.otpCode, trackingId, timeoutMs);
    if (first === "SUCCESS") return;

    let replacementAccessToken: string;
    try {
      replacementAccessToken = await this.accessTokens.refreshAfterProviderTokenRejection(this.context, this.clock().toISOString());
    } catch {
      fail("TOKEN_UNAVAILABLE");
    }
    if (!validCredential(replacementAccessToken)) fail("TOKEN_UNAVAILABLE");
    const second = await this.sendOnce(replacementAccessToken, phone, templateId, input.otpCode, trackingId, timeoutMs);
    if (second !== "SUCCESS") fail("PROVIDER_REJECTED");
  }

  private async sendOnce(
    accessToken: string,
    phone: string,
    templateId: string,
    otpCode: string,
    trackingId: string,
    timeoutMs: number,
  ): Promise<"SUCCESS" | "PROVIDER_TOKEN_INVALID"> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await this.fetcher(ZALO_ZBS_TEMPLATE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", access_token: accessToken },
        body: JSON.stringify({
          phone,
          template_id: templateId,
          template_data: { otp: otpCode },
          tracking_id: trackingId,
        }),
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timeout);
      fail("SEND_FAILED");
    }

    let body: string;
    try {
      body = await readBoundedBody(response);
    } catch {
      clearTimeout(timeout);
      fail("SEND_FAILED");
    }
    clearTimeout(timeout);
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) fail("PROVIDER_REJECTED");

    let parsed: unknown;
    try { parsed = JSON.parse(body); }
    catch { fail("PROVIDER_REJECTED"); }
    if (providerErrorCode(parsed) === "-124") return "PROVIDER_TOKEN_INVALID";
    if (!response.ok || !isDocumentedSuccess(parsed)) fail("PROVIDER_REJECTED");
    return "SUCCESS";
  }
}

function approvedTemplateId(value: string | undefined): string {
  if (value !== APPROVED_ZALO_PARENT_OTP_TEMPLATE_ID) fail("CONFIGURATION_INVALID");
  return APPROVED_ZALO_PARENT_OTP_TEMPLATE_ID;
}

function boundedTimeout(value = ZALO_ZBS_SEND_TIMEOUT_MS): number {
  if (!Number.isInteger(value) || value < 100 || value > 30_000) fail("CONFIGURATION_INVALID");
  return value;
}

function providerPhone(value: string): string {
  if (!/^\+84[1-9]\d{7,10}$/.test(value)) fail("CONFIGURATION_INVALID");
  return value.slice(1);
}

function safeTrackingId(value: string, otpCode: string, phone: string): string {
  if (!/^[A-Za-z0-9]{1,48}$/.test(value) || value.includes(otpCode) || value.includes(phone)) fail("CONFIGURATION_INVALID");
  return value;
}

function opaqueTrackingId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

function validCredential(value: string): boolean {
  return value.length >= 8 && value.length <= 4_096 && value.trim() === value
    && !Array.from(value).some((character) => character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127);
}

function isDocumentedSuccess(value: unknown): boolean {
  if (!isRecord(value) || value.error !== 0 || value.message !== "Success" || !isRecord(value.data)) return false;
  const data = value.data;
  if (!boundedString(data.msg_id, 256) || !digits(data.sent_time) || data.sending_mode !== "1" || !isRecord(data.quota)) return false;
  return digits(data.quota.dailyQuota) && digits(data.quota.remainingQuota);
}

function providerErrorCode(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const error = value.error;
  if (typeof error === "number" && Number.isSafeInteger(error)) return String(error);
  if (typeof error === "string" && error.length >= 1 && error.length <= 32 && error.trim() === error) return error;
  return null;
}

function boundedString(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= maximum;
}

function digits(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readBoundedBody(response: Response, maximumBytes = 16_384): Promise<string> {
  if (!response.body) throw new Error("missing response body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let result = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maximumBytes) throw new Error("response body exceeds bound");
      result += decoder.decode(part.value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function fail(code: ZaloTemplateOtpDeliveryErrorCode): never {
  throw new ZaloTemplateOtpDeliveryError(code);
}
