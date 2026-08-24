import type { AppEnvironment } from "../../../../platform/audit/audit-event";
import type { ParentOtpDeliveryPort } from "../../application/parent-otp-delivery-port";
import type { ParentOtpDelivery } from "../../domain/parent-auth";

export class LocalParentOtpDeliveryAdapter implements ParentOtpDeliveryPort {
  readonly developmentOnly = true;
  readonly deliveries: ParentOtpDelivery[] = [];

  constructor(environment: AppEnvironment) {
    if (environment !== "development") throw new Error("Local Parent OTP delivery is available only in development");
  }

  deliver(input: ParentOtpDelivery): Promise<void> {
    this.deliveries.push({ ...input });
    return Promise.resolve();
  }

  latest(): ParentOtpDelivery | null {
    return this.deliveries.at(-1) ?? null;
  }

  developmentOtpFor(challengeId: ParentOtpDelivery["challengeId"]): string | null {
    for (let index = this.deliveries.length - 1; index >= 0; index -= 1) {
      const delivery = this.deliveries[index]!;
      if (delivery.challengeId === challengeId) return delivery.otpCode;
    }
    return null;
  }
}
