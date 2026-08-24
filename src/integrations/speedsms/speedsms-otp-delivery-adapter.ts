import type { ParentOtpDeliveryPort } from "../../modules/identity/application/parent-otp-delivery-port";
import type { ParentOtpDelivery } from "../../modules/identity/domain/parent-auth";

export const SPEEDSMS_SMS_ENDPOINT = "https://api.speedsms.vn/index.php/sms/send";
// SpeedSMS documents type 4 as its default Verify/Notify sender class; sender is required only for types 3 and 5.
export const SPEEDSMS_PARENT_OTP_SMS_TYPE = 4;
export const SPEEDSMS_PARENT_OTP_SENDER = "";
export const SPEEDSMS_SEND_TIMEOUT_MS = 8_000;

export type SpeedSmsOtpDeliveryErrorCode =
  | "UNSUPPORTED_CHANNEL"
  | "CONFIGURATION_INVALID"
  | "TOKEN_UNAVAILABLE"
  | "SEND_FAILED"
  | "PROVIDER_REJECTED";

const SAFE_PROVIDER_CODES = new Set(["007", "008", "009", "101", "105", "110", "113", "300", "500"]);

export interface SpeedSmsProviderTelemetry {
  httpStatus: number;
  providerStatus: "success" | "error" | null;
  providerCode: string | null;
  transactionPresent: boolean;
  invalidPhoneContainsTarget: boolean;
}

export type SpeedSmsProviderTelemetrySink = (telemetry: SpeedSmsProviderTelemetry) => void;

export class SpeedSmsOtpDeliveryError extends Error {
  constructor(
    readonly code: SpeedSmsOtpDeliveryErrorCode,
    readonly telemetry?: SpeedSmsProviderTelemetry,
  ) {
    super(code === "UNSUPPORTED_CHANNEL"
      ? "SpeedSMS OTP delivery does not support this channel"
      : "SpeedSMS OTP delivery failed");
    this.name = "SpeedSmsOtpDeliveryError";
  }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface SpeedSmsOtpRuntimeConfig {
  accessToken?: string | undefined;
  smsType?: number | undefined;
  sender?: string | undefined;
  timeoutMs?: number | undefined;
}

export class SpeedSmsOtpDeliveryAdapter implements ParentOtpDeliveryPort {
  constructor(
    private readonly config: SpeedSmsOtpRuntimeConfig,
    private readonly fetcher: Fetcher = fetch,
    private readonly telemetrySink: SpeedSmsProviderTelemetrySink = () => undefined,
  ) {}

  async deliver(input: ParentOtpDelivery): Promise<void> {
    if (input.identifierType !== "PHONE") fail("UNSUPPORTED_CHANNEL");
    if (!/^\d{6}$/.test(input.otpCode)) fail("CONFIGURATION_INVALID");
    const accessToken = requiredAccessToken(this.config.accessToken);
    const smsType = requiredSmsType(this.config.smsType);
    const sender = requiredSender(this.config.sender);
    const phone = providerPhone(input.destination);
    const content = otpContent(input.otpCode);
    const timeoutMs = boundedTimeout(this.config.timeoutMs);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await this.fetcher(SPEEDSMS_SMS_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${accessToken}:x`)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ to: [phone], content, sms_type: smsType, sender }),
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

    let parsed: unknown;
    try { parsed = JSON.parse(body); }
    catch {
      const telemetry = providerTelemetry(response.status, null, phone);
      this.report(telemetry);
      fail("PROVIDER_REJECTED", telemetry);
    }
    if (!response.ok || !documentedSuccess(parsed, phone)) {
      const telemetry = providerTelemetry(response.status, parsed, phone);
      this.report(telemetry);
      fail("PROVIDER_REJECTED", telemetry);
    }
  }

  private report(telemetry: SpeedSmsProviderTelemetry): void {
    try { this.telemetrySink(telemetry); }
    catch { /* Diagnostics must not alter delivery behavior. */ }
  }
}

function requiredAccessToken(value: string | undefined): string {
  if (value === undefined || value.length === 0) fail("TOKEN_UNAVAILABLE");
  if (value.length > 4_096 || value.trim() !== value || hasControlCharacter(value)) fail("CONFIGURATION_INVALID");
  return value;
}

function requiredSmsType(value: number | undefined): number {
  if (value !== SPEEDSMS_PARENT_OTP_SMS_TYPE) fail("CONFIGURATION_INVALID");
  return value;
}

function requiredSender(value: string | undefined): string {
  if (value !== SPEEDSMS_PARENT_OTP_SENDER) fail("CONFIGURATION_INVALID");
  return value;
}

function providerPhone(value: string): string {
  const match = /^\+84([1-9]\d{8})$/.exec(value);
  if (!match) fail("CONFIGURATION_INVALID");
  return `0${match[1]}`;
}

function otpContent(otp: string): string {
  const content = `Ma xac thuc PINO cua ban la ${otp}. Ma co hieu luc trong 15 phut.`;
  if (content.length > 160) fail("CONFIGURATION_INVALID");
  return content;
}

function boundedTimeout(value = SPEEDSMS_SEND_TIMEOUT_MS): number {
  if (!Number.isInteger(value) || value < 100 || value > SPEEDSMS_SEND_TIMEOUT_MS) fail("CONFIGURATION_INVALID");
  return value;
}

function documentedSuccess(value: unknown, targetPhone: string): boolean {
  if (!isRecord(value) || value.status !== "success" || value.code !== "00" || !isRecord(value.data)) return false;
  if (!transactionPresent(value.data.tranId) || !Array.isArray(value.data.invalidPhone)) return false;
  return !value.data.invalidPhone.some((phone) => phone === targetPhone);
}

function transactionPresent(value: unknown): boolean {
  return (typeof value === "number" && Number.isSafeInteger(value))
    || (typeof value === "string" && value.length >= 1 && value.length <= 256 && value.trim() === value);
}

function providerTelemetry(httpStatus: number, value: unknown, targetPhone: string): SpeedSmsProviderTelemetry {
  const data = isRecord(value) && isRecord(value.data) ? value.data : null;
  const invalidPhone = data && Array.isArray(data.invalidPhone)
    ? data.invalidPhone
    : isRecord(value) && Array.isArray(value.invalidPhone) ? value.invalidPhone : [];
  return {
    httpStatus,
    providerStatus: isRecord(value) && (value.status === "success" || value.status === "error") ? value.status : null,
    providerCode: safeProviderCode(value),
    transactionPresent: data !== null && transactionPresent(data.tranId),
    invalidPhoneContainsTarget: invalidPhone.some((phone) => phone === targetPhone),
  };
}

function safeProviderCode(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const code = typeof value.code === "number" && Number.isSafeInteger(value.code)
    ? String(value.code)
    : typeof value.code === "string" && value.code.trim() === value.code ? value.code : undefined;
  if (code === "00") return code;
  return code !== undefined && SAFE_PROVIDER_CODES.has(code) ? code : null;
}

function hasControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127;
  });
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
      if (size > maximumBytes) throw new Error("provider response exceeded bound");
      result += decoder.decode(part.value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function fail(code: SpeedSmsOtpDeliveryErrorCode, telemetry?: SpeedSmsProviderTelemetry): never {
  throw new SpeedSmsOtpDeliveryError(code, telemetry);
}
