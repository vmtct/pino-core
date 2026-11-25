import { getPermissionDefinition } from "./permission-registry";

/** PAP-2385: approved singleton identity and composition, not an assignment
 * or provisioning action. Existing system-role lifecycle protection applies. */
export const STAFF_FOUNDATION_ROLE = Object.freeze({
  roleKey: "staff",
  displayName: "Staff",
  roleType: "system",
  status: "active",
  permissionKeys: Object.freeze(["staff.profile.view_self", "staff.schedule.view_self"] as const),
} as const);

export function isReservedStaffFoundationKey(key: string): boolean {
  return key.trim().toLowerCase() === STAFF_FOUNDATION_ROLE.roleKey;
}

export function staffFoundationRegistryMatches(): boolean {
  return STAFF_FOUNDATION_ROLE.permissionKeys.every(key => {
    const definition = getPermissionDefinition(key);
    return !!definition && definition.accessKind === "read" &&
      definition.surfaceApplicability === "TOS" && definition.contextualPolicy === "SELF_STAFF_ONLY" &&
      definition.allowedScopes.includes("CENTER");
  });
}

/** Fail closed on a legacy/custom collision or permission drift. */
export function matchesStaffFoundationRole(role: {
  roleKey: string; roleType: string; status: string; permissionKeys: readonly string[];
}): boolean {
  return staffFoundationRegistryMatches() && role.roleKey === STAFF_FOUNDATION_ROLE.roleKey &&
    role.roleType === STAFF_FOUNDATION_ROLE.roleType && role.status === STAFF_FOUNDATION_ROLE.status &&
    role.permissionKeys.length === STAFF_FOUNDATION_ROLE.permissionKeys.length &&
    new Set(role.permissionKeys).size === role.permissionKeys.length &&
    STAFF_FOUNDATION_ROLE.permissionKeys.every(key => role.permissionKeys.includes(key));
}
