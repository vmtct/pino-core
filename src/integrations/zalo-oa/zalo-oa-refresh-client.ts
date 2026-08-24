export const ZALO_OA_REFRESH_ENDPOINT = "https://oauth.zaloapp.com/v4/oa/access_token";
export const ZALO_OA_REFRESH_TIMEOUT_MS = 8_000;

export interface ZaloOaRefreshClientConfig {
  appId: string;
  appSecret: string;
  timeoutMs?: number;
}

export type ZaloOaRefreshOutcome =
  | { kind: "SUCCESS"; accessToken: string; refreshToken: string; expiresInSeconds: number }
  | { kind: "PRE_DISPATCH_FAILURE"; reasonCode: "LOCAL_CONFIGURATION_INVALID" }
  | { kind: "DISPATCHED_UNCERTAIN"; reasonCode: string; httpStatus?: number; providerCode?: string };

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class ZaloOaRefreshClient {
  constructor(
    private readonly config: ZaloOaRefreshClientConfig,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  async refresh(refreshToken: string): Promise<ZaloOaRefreshOutcome> {
    if (!validConfig(this.config) || !validToken(refreshToken)) {
      return { kind: "PRE_DISPATCH_FAILURE", reasonCode: "LOCAL_CONFIGURATION_INVALID" };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs ?? ZALO_OA_REFRESH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetcher(ZALO_OA_REFRESH_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", secret_key: this.config.appSecret },
        body: new URLSearchParams({ refresh_token: refreshToken, app_id: this.config.appId, grant_type: "refresh_token" }).toString(),
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timeout);
      return { kind: "DISPATCHED_UNCERTAIN", reasonCode: "FETCH_FAILED" };
    }

    let body: string;
    try {
      body = await readBoundedBody(response);
    } catch {
      clearTimeout(timeout);
      return { kind: "DISPATCHED_UNCERTAIN", reasonCode: "RESPONSE_READ_FAILED", httpStatus: response.status };
    }
    clearTimeout(timeout);

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return { kind: "DISPATCHED_UNCERTAIN", reasonCode: "MALFORMED_RESPONSE", httpStatus: response.status };
    }
    const providerCode = safeProviderCode(parsed);
    if (!response.ok) return diagnostic("HTTP_NON_SUCCESS", response.status, providerCode);
    if (hasProviderErrorField(parsed)) return diagnostic("PROVIDER_ERROR_PAYLOAD", response.status, providerCode);
    const result = parseSuccess(parsed);
    if (!result) return diagnostic("INCOMPLETE_SUCCESS_RESPONSE", response.status, providerCode);
    return result;
  }
}

function parseSuccess(value: unknown): Extract<ZaloOaRefreshOutcome, { kind: "SUCCESS" }> | null {
  if (!isRecord(value) || !validToken(value.access_token) || !validToken(value.refresh_token)) return null;
  const expires = parsePositiveInteger(value.expires_in);
  const expire = parsePositiveInteger(value.expire_in);
  if (expires === null && expire === null) return null;
  if (expires !== null && expire !== null && expires !== expire) return null;
  return { kind: "SUCCESS", accessToken: value.access_token, refreshToken: value.refresh_token, expiresInSeconds: expires ?? expire! };
}

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function validConfig(value: ZaloOaRefreshClientConfig): boolean {
  const timeout = value.timeoutMs ?? ZALO_OA_REFRESH_TIMEOUT_MS;
  return /^\d+$/.test(value.appId) && value.appSecret.length >= 1 && value.appSecret.trim() === value.appSecret
    && Number.isInteger(timeout) && timeout >= 100 && timeout <= 30_000;
}

function validToken(value: unknown): value is string {
  return typeof value === "string" && value.length >= 8 && value.length <= 4096 && value.trim() === value && !hasControlCharacter(value);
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

function safeProviderCode(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  const code = value.error;
  if ((typeof code === "string" || typeof code === "number") && String(code).length <= 32) return String(code);
  return undefined;
}

function hasProviderErrorField(value: unknown): boolean {
  return isRecord(value) && Object.prototype.hasOwnProperty.call(value, "error");
}

function diagnostic(reasonCode: string, httpStatus: number, providerCode: string | undefined): Extract<ZaloOaRefreshOutcome, { kind: "DISPATCHED_UNCERTAIN" }> {
  return providerCode === undefined
    ? { kind: "DISPATCHED_UNCERTAIN", reasonCode, httpStatus }
    : { kind: "DISPATCHED_UNCERTAIN", reasonCode, httpStatus, providerCode };
}

async function readBoundedBody(response: Response, maximumBytes = 16_384): Promise<string> {
  if (!response.body) throw new Error("missing body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let result = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maximumBytes) throw new Error("response too large");
      result += decoder.decode(part.value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
