import type { ParentOtpDelivery } from "../domain/parent-auth";

export interface ParentOtpDeliveryPort {
  deliver(input: ParentOtpDelivery): Promise<void>;
}
