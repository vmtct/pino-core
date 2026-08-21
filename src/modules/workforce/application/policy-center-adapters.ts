import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PolicyResolver } from "../../policy-center/application/policy-resolver";
import type { AvailabilityPolicyGate } from "./shift-operations-service";
import type { TimekeepingPolicyGate } from "./timekeeping-service";
import { WORKFORCE_AVAILABILITY_POLICY, WORKFORCE_TIMEKEEPING_POLICY } from "../domain/policy";

export class PolicyCenterAvailabilityGate implements AvailabilityPolicyGate {
  constructor(private readonly resolver: PolicyResolver) {}
  async decide(input: Parameters<AvailabilityPolicyGate["decide"]>[0]): Promise<{ allowed: boolean; reason?: string }> {
    try {
      const resolved = await this.resolver.resolve(WORKFORCE_AVAILABILITY_POLICY, { type: "CENTER", id: input.centerId }, input.now);
      return resolved.value.allowedActions.includes(input.action) ? { allowed: true } : { allowed: false, reason: "ACTION_NOT_ENABLED" };
    } catch (cause) { return denyClosed(cause); }
  }
}

export class PolicyCenterTimekeepingGate implements TimekeepingPolicyGate {
  constructor(private readonly resolver: PolicyResolver) {}
  async decide(input: Parameters<TimekeepingPolicyGate["decide"]>[0]): Promise<{ allowed: boolean; reason?: string }> {
    try {
      const resolved = await this.resolver.resolve(WORKFORCE_TIMEKEEPING_POLICY, { type: "CENTER", id: input.centerId }, input.now);
      return resolved.value.allowedActions.includes(input.action) ? { allowed: true } : { allowed: false, reason: "ACTION_NOT_ENABLED" };
    } catch (cause) { return denyClosed(cause); }
  }
}

function denyClosed(cause: unknown): { allowed: false; reason: string } {
  if (cause instanceof DomainError && cause.code === ErrorCode.PolicyResolutionUnavailable) return { allowed: false, reason: "POLICY_UNAVAILABLE" };
  return { allowed: false, reason: "POLICY_INVALID" };
}
