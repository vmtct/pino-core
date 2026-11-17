// PAP-2098 / PAP-1665 PLT-ATTR: offline cutover plan only. No D1, network or write entrypoint.
import type { PermissionDefinition } from "../../../../modules/access-control/domain/types";

export const SHARED_KEY = "custom_attribute.manage";
const LEGACY = ["identity.parent_custom_attribute.manage", "student.custom_attribute.manage"] as const;
const REQUIRED = ["team.bo.access", "student.profile.view", "membership.subscription.view", "identity.parent_directory.view"];
const ROLE = "pino-center-manager-staging";
const REV1 = ["student.intake.create_center", "student.profile.edit"];
type Identity = Pick<PermissionDefinition, "key" | "domain" | "accessKind" | "surfaceApplicability" | "allowedScopes" | "contextualPolicy">;
interface Assignment {
  id: string; userId: string; centerId: string | null; scopeType: string; centerKey: string | null; status: string;
  userStatus: string; centerStatus: string; effectiveFrom: string; effectiveUntil: string | null;
}
export interface CutoverSnapshot {
  environment: string;
  identities: readonly Identity[];
  legacyGrantRoleKeys: readonly string[];
  role: { id: string; key: string; type: string; status: string; updatedAt: string; permissionKeys: readonly string[] };
  assignments: readonly Assignment[];
  founderBinding: { founderUserId: string; managerRoleId: string; revision: number; status: string; permissionKeys: readonly string[]; revision2Rows: number };
}
function requirePlan(value: unknown, reason: string): asserts value {
  if (!value) throw new Error("PAP2098_" + reason);
}
function sortedUnique(values: readonly string[]): string[] {
  requirePlan(values.every(k => /^[a-z0-9_.-]+$/.test(k)) && new Set(values).size === values.length, "INVALID_OR_DUPLICATE_KEY");
  return [...values].sort();
}
function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify(sortedUnique(a)) === JSON.stringify(sortedUnique(b));
}
function centerMutation(p: Identity, domain: string): boolean {
  return p.domain === domain && p.accessKind === "mutation" && p.surfaceApplicability === "BO"
    && p.contextualPolicy === null && JSON.stringify(p.allowedScopes) === '["CENTER"]';
}
function instant(value: string): number {
  const time = Date.parse(value);
  requirePlan(Number.isFinite(time) && new Date(time).toISOString() === value, "INVALID_TIMESTAMP");
  return time;
}
/** Computes a proposal, never authorizes or executes a write. Re-snapshot at each real step. */
export function planCutover(source: readonly PermissionDefinition[], snapshot: CutoverSnapshot, now: string) {
  requirePlan(snapshot.environment === "staging", "STAGING_ONLY");
  const sourceKeys = sortedUnique(source.map(p => p.key));
  const persisted = sortedUnique(snapshot.identities.map(p => p.key));
  const shared = source.find(p => p.key === SHARED_KEY);
  requirePlan(shared && centerMutation(shared, "custom_attribute"), "SHARED_SOURCE_CONTRACT");
  requirePlan(LEGACY.every(k => !sourceKeys.includes(k)), "ACTIVE_LEGACY_SOURCE");
  requirePlan(!persisted.includes(SHARED_KEY), "IDENTITY_ALREADY_PRESENT_RECONCILE");
  for (const [index, key] of LEGACY.entries()) {
    const old = snapshot.identities.find(p => p.key === key);
    requirePlan(old && centerMutation(old, index === 0 ? "identity" : "student"), "LEGACY_IDENTITY_DRIFT");
  }
  requirePlan(sameKeys(snapshot.legacyGrantRoleKeys, [ROLE]), "EXTRA_OR_MISSING_LEGACY_ROLE");
  const role = snapshot.role;
  requirePlan(role.id && role.key === ROLE && role.type === "custom" && role.status === "active", "TARGET_ROLE_DRIFT");
  const priorKeys = sortedUnique(role.permissionKeys);
  requirePlan(LEGACY.every(k => priorKeys.includes(k)) && REQUIRED.every(k => priorKeys.includes(k))
    && !priorKeys.includes(SHARED_KEY), "ROLE_PERMISSION_DRIFT");
  const at = instant(now);
  instant(role.updatedAt);
  const assignment = snapshot.assignments[0];
  requirePlan(snapshot.assignments.length === 1 && assignment?.id && assignment.userId && assignment.centerId && assignment.scopeType === "CENTER"
    && assignment.centerKey === "can-tho" && assignment.status === "active" && assignment.userStatus === "active"
    && assignment.centerStatus === "active" && instant(assignment.effectiveFrom) <= at
    && (assignment.effectiveUntil === null || instant(assignment.effectiveUntil) > at), "ASSIGNMENT_DRIFT");
  const binding = snapshot.founderBinding;
  requirePlan(binding.founderUserId && assignment.userId !== binding.founderUserId && binding.managerRoleId === role.id && binding.revision === 1 && binding.status === "active" && binding.revision2Rows === 0
    && sameKeys(binding.permissionKeys, REV1), "FOUNDER_REVISION_DRIFT");
  const nextKeys = sortedUnique([...priorKeys.filter(k => !LEGACY.some(old => old === k)), SHARED_KEY]);
  requirePlan(nextKeys.every(k => sourceKeys.includes(k)), "UNRECOGNIZED_RETAINED_PERMISSION");
  return {
    outcome: "PROPOSAL_ONLY" as const,
    identity: { add: shared, expectedPersistedKeys: persisted },
    role: { id: role.id, expectedUpdatedAt: role.updatedAt, previousPermissionKeys: priorKeys, permissionKeys: nextKeys },
    // The executor must prove the entire precondition again under its guarded write boundary,
    // not just the role timestamp: role assignment changes need not update that timestamp.
    expectedAssignment: { ...assignment },
    retainLegacyIdentities: [...LEGACY],
    expectedFounderBinding: { ...binding, permissionKeys: sortedUnique(binding.permissionKeys) },
    founderRevision: 1 as const,
    requiresFreshAdmission: true as const,
  };
}

// Exact plan comparison is a prerequisite, not a transaction or permission grant.
// A real governed executor must check these predicates within its atomic boundary.
export function requireUnchangedCutoverPlan(
  approved: ReturnType<typeof planCutover>,
  source: readonly PermissionDefinition[],
  current: CutoverSnapshot,
  now: string,
) {
  const fresh = planCutover(source, current, now);
  requirePlan(JSON.stringify(fresh) === JSON.stringify(approved), "APPROVED_SNAPSHOT_DRIFT");
  return fresh;
}