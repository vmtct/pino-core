import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { getPermissionDefinition, isPermissionApplicableToSurface } from "./permission-registry";
import type {
  AccessPrincipal,
  AccessResourceContext,
  AccessScopeType,
  AuthorizationDecision,
  EffectiveGrant,
  StaffMemberAccessProof,
  TeamSurface,
} from "./types";

export function evaluateFeatureEntryAuthorization(
  permissionKey: string,
  grants: readonly EffectiveGrant[],
): AuthorizationDecision {
  const definition = getPermissionDefinition(permissionKey);
  if (!definition) return { allowed: false, reason: "PERMISSION_UNKNOWN" };
  if (definition.contextualPolicy !== null) return { allowed: false, reason: "CONTEXTUAL_POLICY_DENIED" };

  const permissionGrants = grants.filter((grant) => grant.permissionKey === permissionKey);
  if (permissionGrants.length === 0) return { allowed: false, reason: "PERMISSION_NOT_GRANTED" };

  let sawScopeMismatch = false;
  for (const grant of permissionGrants) {
    if (!definition.allowedScopes.includes(grant.scopeType)) {
      sawScopeMismatch = true;
      continue;
    }
    return { allowed: true, grant };
  }
  return { allowed: false, reason: sawScopeMismatch ? "SCOPE_MISMATCH" : "PERMISSION_NOT_GRANTED" };
}

export function evaluateFeatureAuthorization(
  principal: AccessPrincipal,
  permissionKey: string,
  resource: AccessResourceContext,
  grants: readonly EffectiveGrant[],
): AuthorizationDecision {
  const definition = getPermissionDefinition(permissionKey);
  if (!definition) return { allowed: false, reason: "PERMISSION_UNKNOWN" };

  const permissionGrants = grants.filter((grant) => grant.permissionKey === permissionKey);
  if (permissionGrants.length === 0) return { allowed: false, reason: "PERMISSION_NOT_GRANTED" };

  let sawScopeMismatch = false;
  for (const grant of permissionGrants) {
    if (!definition.allowedScopes.includes(grant.scopeType)) {
      sawScopeMismatch = true;
      continue;
    }
    const subjectOnlySelfProfileRead = permissionKey === "staff.profile.view_self"
      && definition.contextualPolicy === "SELF_STAFF_ONLY"
      && resource.centerId === undefined
      && resource.pathId === undefined
      && resource.runningClassId === undefined
      && resource.targetStaffMemberId !== undefined;
    if (!subjectOnlySelfProfileRead && !scopeMatches(grant.scopeType, grant.scopeId, resource)) {
      sawScopeMismatch = true;
      continue;
    }
    if (definition.contextualPolicy === "SELF_STAFF_ONLY" && !selfStaffMatches(principal, resource)) {
      return { allowed: false, reason: "CONTEXTUAL_POLICY_DENIED" };
    }
    return { allowed: true, grant };
  }

  return { allowed: false, reason: sawScopeMismatch ? "SCOPE_MISMATCH" : "PERMISSION_NOT_GRANTED" };
}

export function evaluateSurfaceEntitlement(
  principal: AccessPrincipal,
  surface: TeamSurface,
  resource: AccessResourceContext,
  grants: readonly EffectiveGrant[],
  staffMemberProof: StaffMemberAccessProof | null = null,
): AuthorizationDecision {
  if (surface === "TOS") {
    // A verified, protected GLOBAL Founder role may enter TOS without a
    // synthetic StaffMember. Staff SELF_STAFF_ONLY permissions remain enforced
    // independently for each data operation; this only authorizes the surface.
    const founderGrant = grants.find(grant =>
      grant.roleKey === "founder" && grant.roleType === "system" &&
      grant.scopeType === "GLOBAL" && grant.scopeId === null);
    if (founderGrant) return { allowed: true, grant: founderGrant };
    if (!principal.staffMemberId) return { allowed: false, reason: "TOS_STAFF_REQUIRED" };
    if (!staffMemberProof || staffMemberProof.staffMemberId !== principal.staffMemberId || !staffMemberProof.active) {
      return { allowed: false, reason: "TOS_STAFF_INACTIVE" };
    }

    const entryGate = resource.centerId === undefined && resource.pathId === undefined && resource.runningClassId === undefined;
    for (const grant of grants) {
      const definition = getPermissionDefinition(grant.permissionKey);
      if (!definition || !isPermissionApplicableToSurface(definition, "TOS")) continue;
      if (!definition.allowedScopes.includes(grant.scopeType)) continue;
      if (!entryGate && !scopeMatches(grant.scopeType, grant.scopeId, resource)) continue;
      return { allowed: true, grant };
    }
    return { allowed: false, reason: "TOS_PERMISSION_REQUIRED" };
  }

  const boDefinition = getPermissionDefinition("team.bo.access");
  if (!boDefinition) return { allowed: false, reason: "PERMISSION_UNKNOWN" };
  for (const grant of grants) {
    if (grant.permissionKey !== "team.bo.access") continue;
    if (!boDefinition.allowedScopes.includes(grant.scopeType)) continue;
    if (!scopeMatches(grant.scopeType, grant.scopeId, resource)) continue;
    return { allowed: true, grant };
  }
  return { allowed: false, reason: "BO_ENTITLEMENT_REQUIRED" };
}

export function evaluateBoSurfaceEntryEntitlement(
  grants: readonly EffectiveGrant[],
): AuthorizationDecision {
  const boDefinition = getPermissionDefinition("team.bo.access");
  if (!boDefinition) return { allowed: false, reason: "PERMISSION_UNKNOWN" };
  for (const grant of grants) {
    if (grant.permissionKey !== "team.bo.access") continue;
    if (!boDefinition.allowedScopes.includes(grant.scopeType)) continue;
    return { allowed: true, grant };
  }
  return { allowed: false, reason: "BO_ENTITLEMENT_REQUIRED" };
}


export function scopeMatches(
  scopeType: AccessScopeType,
  scopeId: CanonicalId | null,
  resource: AccessResourceContext,
): boolean {
  switch (scopeType) {
    case "GLOBAL":
      return scopeId === null;
    case "CENTER":
      return scopeId !== null && resource.centerId === scopeId;
    case "PATH":
      return scopeId !== null && resource.pathId === scopeId;
    case "RUNNING_CLASS":
      return scopeId !== null && resource.runningClassId === scopeId;
  }
}

function selfStaffMatches(principal: AccessPrincipal, resource: AccessResourceContext): boolean {
  return principal.staffMemberId !== null
    && resource.targetStaffMemberId !== undefined
    && principal.staffMemberId === resource.targetStaffMemberId;
}
