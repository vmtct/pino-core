import type { AppEnvironment } from "../../../../platform/audit/audit-event";
import type { ParentOtpDeliveryPort } from "../../application/parent-otp-delivery-port";
import type { ParentOtpDelivery } from "../../domain/parent-auth";

export class LocalParentOtpDeliveryAdapter implements ParentOtpDeliveryPort {
  readonly deliveries: ParentOtpDelivery[] = [];

  constructor(environment: AppEnvironment) {
    if (environment === "production") throw new Error("Local Parent OTP delivery is forbidden in production");
  }

  deliver(input: ParentOtpDelivery): Promise<void> {
    this.deliveries.push({ ...input });
    return Promise.resolve();
  }

  latest(): ParentOtpDelivery | null {
    return this.deliveries.at(-1) ?? null;
  }
}
