// PAP-2009 / PLT-ACCESS: pure, fail-closed projection for an explicitly admitted
// Founder operational Manager-role binding. No persistence or runtime wiring.
import { getPermissionDefinition } from "./permission-registry";
import type { AccessPrincipal, EffectiveGrant } from "./types";
import type { CanonicalId } from "../../../platform/ids/canonical-id";

export interface FounderManagerProjectionInput {
  principal: AccessPrincipal;
  // Must come from canonical persisted active user state, never caller claims.
  activeUser: boolean;
  grants: readonly EffectiveGrant[];
  // Must be resolved from the governed role binding, not a role label or actor email.
  admittedManagerRoleId: CanonicalId<"access_role"> | null;
  activeCenterIds: readonly CanonicalId<"center">[];
}

/** Project only explicitly admitted CENTER-only, non-self operational grants.
 * Existing GLOBAL permissions continue through the normal evaluator unchanged.
 * Consumers must still enforce domain-specific resource affiliation and audit.
 */
export function projectFounderManagerCenterGrants(input: FounderManagerProjectionInput): EffectiveGrant[] {
  const { activeUser, grants, admittedManagerRoleId, activeCenterIds } = input;
  if (!activeUser || admittedManagerRoleId === null) return [];
  if (!grants.some(g => g.roleType === "system" && g.roleKey === "founder" &&
    g.scopeType === "GLOBAL" && g.scopeId === null)) return [];

  const projected: EffectiveGrant[] = [];
  const seen = new Set<string>();
  for (const grant of grants) {
    if (grant.roleId !== admittedManagerRoleId || grant.roleType !== "custom" ||
      grant.scopeType !== "GLOBAL" || grant.scopeId !== null) continue;
    const definition = getPermissionDefinition(grant.permissionKey);
    if (!definition || definition.contextualPolicy !== null ||
      definition.allowedScopes.length !== 1 || definition.allowedScopes[0] !== "CENTER") continue;
    for (const centerId of activeCenterIds) {
      const key = JSON.stringify([grant.roleId,definition.key,centerId]);
      if (seen.has(key)) continue;
      seen.add(key);
      projected.push({...grant,scopeType:"CENTER",scopeId:centerId,
        surfaceApplicability:definition.surfaceApplicability,contextualPolicy:definition.contextualPolicy});
    }
  }
  return projected;
}
