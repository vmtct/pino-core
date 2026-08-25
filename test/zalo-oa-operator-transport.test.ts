import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ZaloOaRefreshClient } from "../src/integrations/zalo-oa/zalo-oa-refresh-client";
import { encodeBase64Url, ZaloOaTokenCipher } from "../src/integrations/zalo-oa/zalo-oa-token-crypto";
import { ZaloOaTokenService } from "../src/integrations/zalo-oa/zalo-oa-token-service";
import { ZaloOaTokenStore } from "../src/integrations/zalo-oa/zalo-oa-token-store";
import { executeZaloOaOperatorRequest } from "../src/transport/operations/zalo-oa-operations";

const NOW = "2026-08-24T08:00:00.000Z";
const ACCESS = "operator-dummy-access-token";
const REFRESH = "operator-dummy-refresh-token";
const REAUTHORIZED_ACCESS = "operator-new-access-token";
const REAUTHORIZED_REFRESH = "operator-new-refresh-token";
const KEY = encodeBase64Url(new Uint8Array(32).fill(11));
describe("private Zalo OA operator transport", () => {
  it("bootstraps once, persists ciphertext only, and performs guarded reauthorization", async () => {
    const integrationKey = "PINO_PARENT_OTP";
    const request = input("INITIAL_BOOTSTRAP", 1);
    const logger = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
    ];
    const invalidExpiry = { ...request, accessExpiresAt: "2026-08-24T07:59:59.000Z" };
    await expect(executeZaloOaOperatorRequest(stagingEnv(), invalidExpiry, { clock }))
      .rejects.toMatchObject({ code: "PLATFORM_INVALID_INPUT", httpStatus: 400 });
    const result = await executeZaloOaOperatorRequest(stagingEnv(), request, { clock });
    const row = await rawRow(integrationKey);
    const audit = await auditRows(integrationKey);

    expect(result).toEqual({ integrationKey, status: "ACTIVE", tokenVersion: 1, accessExpiresAt: "2026-08-24T08:01:00.000Z" });
    expect(JSON.stringify(row)).not.toContain(ACCESS);
    expect(JSON.stringify(row)).not.toContain(REFRESH);
    expect(JSON.stringify(audit)).not.toContain(ACCESS);
    expect(JSON.stringify(audit)).not.toContain(REFRESH);
    expect(JSON.stringify(result)).not.toContain(ACCESS);
    expect(JSON.stringify(result)).not.toContain(REFRESH);

    await expect(executeZaloOaOperatorRequest(stagingEnv(), request, { clock }))
      .rejects.toMatchObject({ code: "PLATFORM_CONFLICT", httpStatus: 409 });

    const store = new ZaloOaTokenStore(env.DB, integrationKey);
    const cipher = await ZaloOaTokenCipher.fromBase64UrlKey(KEY);
    const service = new ZaloOaTokenService(
      store,
      cipher,
      new ZaloOaRefreshClient({ appId: "123456", appSecret: "operator-dummy-app-secret" }, () => Promise.resolve(Response.json({ error: -1 }))),
      clock,
    );
    await expect(service.getValidZaloOaAccessToken(createRequestContext("staging"), NOW))
      .rejects.toMatchObject({ code: "ZALO_OA_REFRESH_OUTCOME_UNCERTAIN" });

    const reauthorizationResult = await executeZaloOaOperatorRequest(stagingEnv(), {
      operation: "REAUTHORIZE",
      accessToken: REAUTHORIZED_ACCESS,
      refreshToken: REAUTHORIZED_REFRESH,
      accessExpiresAt: "2026-08-25T08:00:00.000Z",
    }, { clock });
    expect(reauthorizationResult).toMatchObject({ integrationKey, status: "ACTIVE", tokenVersion: 2 });
    const reauthorizedRow = await rawRow(integrationKey);
    const reauthorizedAudit = await auditRows(integrationKey);
    expect(JSON.stringify(reauthorizedRow)).not.toContain(REAUTHORIZED_ACCESS);
    expect(JSON.stringify(reauthorizedRow)).not.toContain(REAUTHORIZED_REFRESH);
    expect(JSON.stringify(reauthorizedAudit)).not.toContain(REAUTHORIZED_ACCESS);
    expect(JSON.stringify(reauthorizedAudit)).not.toContain(REAUTHORIZED_REFRESH);
    await expect(executeZaloOaOperatorRequest(stagingEnv(), {
      operation: "REAUTHORIZE",
      accessToken: REAUTHORIZED_ACCESS,
      refreshToken: REAUTHORIZED_REFRESH,
      accessExpiresAt: "2026-08-25T08:00:00.000Z",
    }, { clock })).rejects.toMatchObject({ code: "PLATFORM_CONFLICT", httpStatus: 409 });
    for (const spy of logger) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it("fails closed for missing secrets, invalid KEK, and an extra request field without disclosure", async () => {
    const unconfiguredProduction = { DB: env.DB, APP_ENV: "production" as const, ZALO_APP_ID: "123456" };
    await expect(executeZaloOaOperatorRequest(unconfiguredProduction, input("INITIAL_BOOTSTRAP", 60)))
      .rejects.toMatchObject({ code: "PLATFORM_INTERNAL_ERROR", httpStatus: 503 });

    const missingKey = { DB: env.DB, APP_ENV: "staging" as const, ZALO_APP_ID: "123456", ZALO_APP_SECRET: "configured" };
    await expect(executeZaloOaOperatorRequest(missingKey, input("INITIAL_BOOTSTRAP", 60)))
      .rejects.toMatchObject({ code: "PLATFORM_INTERNAL_ERROR", httpStatus: 503 });

    const invalidKey = stagingEnv({ ZALO_TOKEN_ENCRYPTION_KEY: "not-a-key" });
    const invalidKeyError = await capture(executeZaloOaOperatorRequest(invalidKey, input("INITIAL_BOOTSTRAP", 60)));
    expect(invalidKeyError).toMatchObject({ code: "PLATFORM_INVALID_INPUT", httpStatus: 400 });
    expect(JSON.stringify(invalidKeyError)).not.toContain(ACCESS);
    expect(JSON.stringify(invalidKeyError)).not.toContain(REFRESH);

    const extra = { ...input("INITIAL_BOOTSTRAP", 60), unexpected: ACCESS };
    const extraFieldError = await capture(executeZaloOaOperatorRequest(stagingEnv(), extra));
    expect(extraFieldError).toMatchObject({ code: "PLATFORM_INVALID_INPUT", httpStatus: 400 });
    expect(JSON.stringify(extraFieldError)).not.toContain(ACCESS);
  });
});

function stagingEnv(overrides: Partial<Record<"ZALO_APP_ID" | "ZALO_APP_SECRET" | "ZALO_TOKEN_ENCRYPTION_KEY", string>> = {}) {
  return {
    DB: env.DB,
    APP_ENV: "staging" as const,
    ZALO_APP_ID: "123456",
    ZALO_APP_SECRET: "operator-dummy-app-secret",
    ZALO_TOKEN_ENCRYPTION_KEY: KEY,
    ...overrides,
  };
}

function input(operation: "INITIAL_BOOTSTRAP" | "REAUTHORIZE", minutes: number) {
  return { operation, accessToken: ACCESS, refreshToken: REFRESH, accessExpiresAt: new Date(Date.parse(NOW) + minutes * 60_000).toISOString() };
}

function clock(): Date { return new Date(NOW); }
function rawRow(integrationKey: string): Promise<Record<string, unknown> | null> {
  return env.DB.prepare("SELECT * FROM zalo_oa_token_states WHERE integration_key=?").bind(integrationKey).first<Record<string, unknown>>();
}
function auditRows(integrationKey: string): Promise<D1Result<Record<string, unknown>>> {
  return env.DB.prepare("SELECT payload_json FROM audit_events WHERE action LIKE 'integration.zalo_oa_%' AND payload_json LIKE ?")
    .bind(`%${integrationKey}%`).all<Record<string, unknown>>();
}
async function capture(promise: Promise<unknown>): Promise<unknown> {
  try { await promise; throw new Error("expected rejection"); }
  catch (error) { return error; }
}
