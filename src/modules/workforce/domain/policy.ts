import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { PolicyDefinition } from "../../policy-center/domain/policy";

export type AvailabilityPolicyAction = "EDIT" | "SUBMIT";
export type TimekeepingPolicyAction = "CHECK_IN" | "CHECK_OUT";
export interface WorkforceAvailabilityPolicy { allowedActions: readonly AvailabilityPolicyAction[] }
export interface WorkforceTimekeepingPolicy { allowedActions: readonly TimekeepingPolicyAction[] }
export interface WorkforceWindowPolicy { autoLock: { enabled: boolean; timeLocal: string; daysBeforeWeekStart: number } }

export const WORKFORCE_AVAILABILITY_POLICY: PolicyDefinition<WorkforceAvailabilityPolicy> = {
  domain: "workforce",
  key: "AVAILABILITY_ELIGIBILITY",
  validate: (value) => capabilityPolicy(value, ["EDIT", "SUBMIT"]),
};


export const WORKFORCE_AVAILABILITY_WINDOW_POLICY: PolicyDefinition<WorkforceWindowPolicy> = {
  domain: "workforce",
  key: "AVAILABILITY_WINDOW_V1",
  validate: windowPolicy,
};

export const WORKFORCE_PLANNING_WINDOW_POLICY: PolicyDefinition<WorkforceWindowPolicy> = {
  domain: "workforce",
  key: "PLANNING_WINDOW_V1",
  validate: windowPolicy,
};

/** Historical Policy Center schema kept for reading immutable published versions; no Timekeeping runtime gate (PAP-1186). */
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

function windowPolicy(value: unknown): WorkforceWindowPolicy {
  if (!isRecord(value) || Object.keys(value).length != 1 || !isRecord(value.autoLock)) malformedWindow();
  const autoLock = value.autoLock;
  if (Object.keys(autoLock).some((key) => !["enabled","timeLocal","daysBeforeWeekStart"].includes(key))) malformedWindow();
  if (typeof autoLock.enabled !== "boolean" || typeof autoLock.timeLocal !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(autoLock.timeLocal)) malformedWindow();
  if (!Number.isSafeInteger(autoLock.daysBeforeWeekStart) || Number(autoLock.daysBeforeWeekStart) < 0 || Number(autoLock.daysBeforeWeekStart) > 14) malformedWindow();
  return { autoLock: { enabled: autoLock.enabled, timeLocal: autoLock.timeLocal, daysBeforeWeekStart: Number(autoLock.daysBeforeWeekStart) } };
}
function malformedWindow(): never { throw new DomainError({ code: ErrorCode.PolicyInvalidPayload, message: "Workforce window policy is invalid", category: "validation", httpStatus: 400 }); }
