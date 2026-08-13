import type { CanonicalId } from "../../../platform/ids/canonical-id";

export const ACCESS_POLICY_VERSION = "pino-access-2026-08-v1";
export type AccessReason = "trial_premium" | "premium_home_path" | "premium_explore" | "free_explore";
export type DenialReason = "weekly_explore_limit" | "subscription_required" | "trial_expired" | "content_not_available";

export type EligibilityDecision =
  | { outcome:"eligible"; reason:AccessReason; policyVersion:string; consumesExploreQuota:boolean; weekStartsOn:string; trialId:CanonicalId<"student_trial">|null; subscriptionId:CanonicalId<"subscription">|null; enrollmentId:CanonicalId<"enrollment">|null }
  | { outcome:"ineligible"; reason:DenialReason; policyVersion:string; upgradeSuggested:boolean };
