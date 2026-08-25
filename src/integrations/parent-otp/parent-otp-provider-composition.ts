import type { RequestContext } from "../../app/request-context";
import type { ParentOtpDeliveryPort } from "../../modules/identity/application/parent-otp-delivery-port";
import {
  SPEEDSMS_PARENT_OTP_SENDER,
  SPEEDSMS_PARENT_OTP_SMS_TYPE,
  SpeedSmsOtpDeliveryAdapter,
  type SpeedSmsProviderTelemetry,
} from "../speedsms/speedsms-otp-delivery-adapter";
import type { SpeedSmsTransportTelemetry } from "../speedsms/speedsms-http-transport";
import { createZaloParentOtpDeliveryAdapter, type ZaloParentOtpRuntimeConfig } from "../zalo-oa/zalo-parent-otp-composition";

export type ParentOtpProvider = "speedsms" | "zalo";

export interface ParentOtpProviderRuntimeConfig extends ZaloParentOtpRuntimeConfig {
  provider?: string | undefined;
  speedSmsAccessToken?: string | undefined;
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function createParentOtpDeliveryAdapter(input: {
  db: D1Database;
  context: RequestContext;
  config: ParentOtpProviderRuntimeConfig;
  clock?: () => Date;
  fetcher?: Fetcher;
}): ParentOtpDeliveryPort {
  if (input.config.provider === "speedsms") {
    return new SpeedSmsOtpDeliveryAdapter({
      accessToken: input.config.speedSmsAccessToken,
      smsType: SPEEDSMS_PARENT_OTP_SMS_TYPE,
      sender: SPEEDSMS_PARENT_OTP_SENDER,
    }, input.fetcher,
    input.context.environment === "staging" ? stagingDiagnostic : undefined,
    input.context.environment === "staging" ? stagingTransportDiagnostic : undefined);
  }
  if (input.config.provider === "zalo") {
    return createZaloParentOtpDeliveryAdapter({
      db: input.db,
      context: input.context,
      config: input.config,
      ...(input.clock === undefined ? {} : { clock: input.clock }),
      ...(input.fetcher === undefined ? {} : { fetcher: input.fetcher }),
    });
  }
  return new UnavailableParentOtpDeliveryAdapter();
}

function stagingDiagnostic(telemetry: SpeedSmsProviderTelemetry): void {
  console.warn("speedsms_parent_otp_delivery_rejected", telemetry);
}

function stagingTransportDiagnostic(telemetry: SpeedSmsTransportTelemetry): void {
  console.warn("speedsms_parent_otp_transport_failed", telemetry);
}

class UnavailableParentOtpDeliveryAdapter implements ParentOtpDeliveryPort {
  deliver(): Promise<void> {
    return Promise.reject(new Error("Parent OTP provider configuration is unavailable"));
  }
}
