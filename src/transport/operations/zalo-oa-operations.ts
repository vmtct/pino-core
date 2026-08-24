import { createRequestContext } from "../../app/request-context";
import { ZaloOaRefreshClient } from "../../integrations/zalo-oa/zalo-oa-refresh-client";
import { ZaloOaTokenCipher } from "../../integrations/zalo-oa/zalo-oa-token-crypto";
import { ZaloOaTokenError } from "../../integrations/zalo-oa/zalo-oa-token-errors";
import { PINO_ZALO_OA_INTEGRATION_KEY, ZaloOaTokenService } from "../../integrations/zalo-oa/zalo-oa-token-service";
import { ZaloOaTokenStore } from "../../integrations/zalo-oa/zalo-oa-token-store";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

export type ZaloOaOperatorOperation = "INITIAL_BOOTSTRAP" | "REAUTHORIZE";

export interface ZaloOaOperatorRequest {
  operation: ZaloOaOperatorOperation;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: string;
}

export interface ZaloOaOperatorResponse {
  integrationKey: string;
  status: "ACTIVE";
  tokenVersion: number;
  accessExpiresAt: string;
}

interface OperatorDependencies {
  clock?: () => Date;
}

interface ZaloOaOperatorEnv {
  DB: D1Database;
  APP_ENV: string;
  ZALO_APP_ID?: string;
  ZALO_APP_SECRET?: string;
  ZALO_TOKEN_ENCRYPTION_KEY?: string;
}

export async function executeZaloOaOperatorRequest(
  env: ZaloOaOperatorEnv,
  request: ZaloOaOperatorRequest,
  dependencies: OperatorDependencies = {},
): Promise<ZaloOaOperatorResponse> {
  const input = validateRequest(request);
  const config = operatorConfig(env);
  const clock = dependencies.clock ?? (() => new Date());

  try {
    const store = new ZaloOaTokenStore(env.DB, PINO_ZALO_OA_INTEGRATION_KEY);
    const cipher = await ZaloOaTokenCipher.fromBase64UrlKey(config.tokenEncryptionKey);
    const service = new ZaloOaTokenService(
      store,
      cipher,
      new ZaloOaRefreshClient({ appId: config.appId, appSecret: config.appSecret }),
      clock,
    );
    const context = createRequestContext(env.APP_ENV);
    if (input.operation === "INITIAL_BOOTSTRAP") await service.bootstrapInitial(context, input);
    else await service.reauthorize(context, input);
    const state = await store.read();
    if (!state || state.status !== "ACTIVE") unavailable();
    return {
      integrationKey: state.integrationKey,
      status: "ACTIVE",
      tokenVersion: state.tokenVersion,
      accessExpiresAt: state.accessExpiresAt,
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if (error instanceof ZaloOaTokenError && error.code === "ZALO_OA_BOOTSTRAP_CONFLICT") conflict();
    if (error instanceof ZaloOaTokenError && error.code === "ZALO_OA_PRE_DISPATCH_FAILURE") invalid();
    unavailable();
  }
}

function validateRequest(value: unknown): ZaloOaOperatorRequest {
  if (!isRecord(value)) invalid();
  const keys = Object.keys(value).sort();
  const expected = ["accessExpiresAt", "accessToken", "operation", "refreshToken"];
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) invalid();
  if (value.operation !== "INITIAL_BOOTSTRAP" && value.operation !== "REAUTHORIZE") invalid();
  if (typeof value.accessToken !== "string" || typeof value.refreshToken !== "string" || typeof value.accessExpiresAt !== "string") invalid();
  return {
    operation: value.operation,
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    accessExpiresAt: value.accessExpiresAt,
  };
}

function operatorConfig(env: ZaloOaOperatorEnv): { appId: string; appSecret: string; tokenEncryptionKey: string } {
  if (env.APP_ENV !== "staging" && env.APP_ENV !== "production") unavailable();
  const appId = env.ZALO_APP_ID;
  const appSecret = env.ZALO_APP_SECRET;
  const tokenEncryptionKey = env.ZALO_TOKEN_ENCRYPTION_KEY;
  if (!nonEmpty(appId) || !/^\d+$/.test(appId) || !nonEmpty(appSecret) || !nonEmpty(tokenEncryptionKey)) unavailable();
  return { appId, appSecret, tokenEncryptionKey };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function invalid(): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message: "Zalo OA operator request is invalid", category: "validation", httpStatus: 400 });
}

function conflict(): never {
  throw new DomainError({ code: ErrorCode.Conflict, message: "Zalo OA operation conflicts with current integration state", category: "conflict", httpStatus: 409 });
}

function unavailable(): never {
  throw new DomainError({ code: ErrorCode.Internal, message: "Zalo OA operator operation is unavailable", category: "infrastructure", httpStatus: 503 });
}
