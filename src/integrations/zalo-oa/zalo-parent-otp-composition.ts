import type { RequestContext } from "../../app/request-context";
import type { ParentOtpDeliveryPort } from "../../modules/identity/application/parent-otp-delivery-port";
import { ZaloOaRefreshClient } from "./zalo-oa-refresh-client";
import { ZaloOaTokenCipher } from "./zalo-oa-token-crypto";
import { PINO_ZALO_OA_INTEGRATION_KEY, ZaloOaTokenService } from "./zalo-oa-token-service";
import { ZaloOaTokenStore } from "./zalo-oa-token-store";
import { ZaloTemplateOtpDeliveryAdapter } from "./zalo-template-otp-delivery-adapter";

export interface ZaloParentOtpRuntimeConfig {
  appId?: string | undefined;
  appSecret?: string | undefined;
  tokenEncryptionKey?: string | undefined;
  templateId?: string | undefined;
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function createZaloParentOtpDeliveryAdapter(input: {
  db: D1Database;
  context: RequestContext;
  config: ZaloParentOtpRuntimeConfig;
  clock?: () => Date;
  fetcher?: Fetcher;
}): ParentOtpDeliveryPort {
  const clock = input.clock ?? (() => new Date());
  const fetcher = input.fetcher ?? fetch;
  return new ZaloTemplateOtpDeliveryAdapter({
    async getValidZaloOaAccessToken(context, effectiveAt) {
      const { appId, appSecret, tokenEncryptionKey } = requiredTokenConfig(input.config);
      const cipher = await ZaloOaTokenCipher.fromBase64UrlKey(tokenEncryptionKey);
      const service = new ZaloOaTokenService(
        new ZaloOaTokenStore(input.db, PINO_ZALO_OA_INTEGRATION_KEY),
        cipher,
        new ZaloOaRefreshClient({ appId, appSecret }, fetcher),
        clock,
      );
      return service.getValidZaloOaAccessToken(context, effectiveAt);
    },
    async refreshAfterProviderTokenRejection(context, effectiveAt) {
      const { appId, appSecret, tokenEncryptionKey } = requiredTokenConfig(input.config);
      const cipher = await ZaloOaTokenCipher.fromBase64UrlKey(tokenEncryptionKey);
      const service = new ZaloOaTokenService(
        new ZaloOaTokenStore(input.db, PINO_ZALO_OA_INTEGRATION_KEY),
        cipher,
        new ZaloOaRefreshClient({ appId, appSecret }, fetcher),
        clock,
      );
      return service.refreshAfterProviderTokenRejection(context, effectiveAt);
    },
  }, input.context, { templateId: input.config.templateId }, fetcher, clock);
}

function requiredTokenConfig(config: ZaloParentOtpRuntimeConfig): {
  appId: string;
  appSecret: string;
  tokenEncryptionKey: string;
} {
  if (!config.appId || !/^\d+$/.test(config.appId) || !safeSecret(config.appSecret) || !config.tokenEncryptionKey) {
    throw new Error("Zalo Parent OTP provider configuration is unavailable");
  }
  return { appId: config.appId, appSecret: config.appSecret, tokenEncryptionKey: config.tokenEncryptionKey };
}

function safeSecret(value: string | undefined): value is string {
  if (!value) return false;
  return value.trim() === value && !Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127;
  });
}
