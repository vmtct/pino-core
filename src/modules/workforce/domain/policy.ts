import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PolicyDefinition } from "../../policy-center/domain/policy";

export type AvailabilityPolicyAction = "EDIT" | "SUBMIT";
export type TimekeepingPolicyAction = "CHECK_IN" | "CHECK_OUT";
export interface WorkforceAvailabilityPolicy { allowedActions: readonly AvailabilityPolicyAction[] }
export interface WorkforceTimekeepingPolicy { allowedActions: readonly TimekeepingPolicyAction[] }

export const WORKFORCE_AVAILABILITY_POLICY: PolicyDefinition<WorkforceAvailabilityPolicy> = {
  domain: "workforce",
  key: "AVAILABILITY_ELIGIBILITY",
  validate: (value) => capabilityPolicy(value, ["EDIT", "SUBMIT"]),
};

export const WORKFORCE_TIMEKEEPING_POLICY: PolicyDefinition<WorkforceTimekeepingPolicy> = {
  domain: "workforce",
  key: "TIMEKEEPING_ELIGIBILITY",
  validate: (value) => capabilityPolicy(value, ["CHECK_IN", "CHECK_OUT"]),
};

function capabilityPolicy<T extends string>(value: unknown, supported: readonly T[]): { allowedActions: readonly T[] } {
  if (!isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.allowedActions)) malformed();
  const actions = value.allowedActions;
  if (actions.some((item) => typeof item !== "string" || !supported.includes(item as T))) malformed();
  const unique = [...new Set(actions as T[])];
  if (unique.length !== actions.length) malformed();
  return { allowedActions: unique };
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function malformed(): never { throw new DomainError({ code: ErrorCode.PolicyInvalidPayload, message: "Workforce policy must contain only unique supported allowedActions", category: "validation", httpStatus: 400 }); }
