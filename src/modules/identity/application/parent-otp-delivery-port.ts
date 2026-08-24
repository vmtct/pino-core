import type { ParentAuthChallengeId, ParentOtpDelivery } from "../domain/parent-auth";

export interface ParentOtpDeliveryPort {
  readonly developmentOnly?: true;
  deliver(input: ParentOtpDelivery): Promise<void>;
  developmentOtpFor?(challengeId: ParentAuthChallengeId): string | null;
}
