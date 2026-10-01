import { DELIVERY_FUTURE_RESERVATION_POLICY } from "../modules/delivery/domain/admission-policy";
import { DELIVERY_MATERIALIZATION_POLICY } from "../modules/delivery/domain/materialization-policy";
import { PIANO_PRACTICE_ACCESS_POLICY } from "../modules/member-content/domain/member-content";
import { MEMBERSHIP_RENEWAL_GRACE_POLICY } from "../modules/membership/domain/commercial";
import { SPECIALTY_COMPLETION_POLICY, SPECIALTY_PURCHASE_POLICY, SPECIALTY_REWARD_POLICY, SPECIALTY_SESSION_SETTLEMENT_POLICY } from "../modules/membership/domain/specialty";
import { BRING_A_FRIEND_POLICY, MONTHLY_PATH_PASS_POLICY, OPEN_STUDIO_CANCELLATION_POLICY, PUBLIC_ACQUISITION_POLICY } from "../modules/open-studio/domain/open-studio";
import { PolicyDefinitionRegistry } from "../modules/policy-center/application/policy-definition-registry";
import { WORKFORCE_AVAILABILITY_POLICY, WORKFORCE_AVAILABILITY_WINDOW_POLICY, WORKFORCE_PLANNING_WINDOW_POLICY, WORKFORCE_TIMEKEEPING_POLICY } from "../modules/workforce/domain/policy";

export function createPolicyDefinitionRegistry(): PolicyDefinitionRegistry {
  return new PolicyDefinitionRegistry([
    { definition: WORKFORCE_AVAILABILITY_POLICY, managementPermission: "workforce.policy.manage", targetTypes: ["CENTER"] },
    { definition: WORKFORCE_AVAILABILITY_WINDOW_POLICY, managementPermission: "workforce.policy.manage", centerManagementPermission: "workforce.policy.manage_center", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: WORKFORCE_PLANNING_WINDOW_POLICY, managementPermission: "workforce.policy.manage", centerManagementPermission: "workforce.policy.manage_center", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: WORKFORCE_TIMEKEEPING_POLICY, managementPermission: "workforce.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: DELIVERY_MATERIALIZATION_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: DELIVERY_FUTURE_RESERVATION_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: MEMBERSHIP_RENEWAL_GRACE_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: SPECIALTY_PURCHASE_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: SPECIALTY_SESSION_SETTLEMENT_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: SPECIALTY_COMPLETION_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: SPECIALTY_REWARD_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: PIANO_PRACTICE_ACCESS_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: MONTHLY_PATH_PASS_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: BRING_A_FRIEND_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: PUBLIC_ACQUISITION_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
    { definition: OPEN_STUDIO_CANCELLATION_POLICY, managementPermission: "learning.policy.manage", targetTypes: ["GLOBAL", "CENTER"] },
  ]);
}