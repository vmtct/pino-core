// PAP-2189 / PAP-2026 PNR-WISH. Offline plan only; never an authorization decision.
// A trusted, authenticated adapter must independently resolve the exact synthetic fixture,
// authorize each canonical AccessService command, and verify the resulting audit/readback.
export const WISH_QA_CENTER = "01a1f042-17c4-7f59-97a6-78e92503a2ca";
export const WISH_QA_ROLES = [
  { kind: "manager", roleKey: "pap2189-wish-qa-manager", displayName: "[QA] Wish Manager", permissionKeys: ["team.bo.access", "pinoria.wish_event.view", "pinoria.wish_event.invalidate"] },
  { kind: "staff", roleKey: "pap2189-wish-qa-staff", displayName: "[QA] Wish Staff", permissionKeys: ["student.arrival.manage", "pinoria.wish.view", "pinoria.wish.draw"] },
] as const;
type Kind = typeof WISH_QA_ROLES[number]["kind"];
type FixtureTarget = { kind: Kind; userId: string; existingAssignmentIds: readonly string[] };
type ExistingRole = { roleKey: string };
type ProvisionInput = {
  environment: string; centerId: string; actorUserId: string;
  targets: readonly FixtureTarget[]; existingRoles: readonly ExistingRole[];
  materializedKeys: readonly string[]; now: string; effectiveUntil: string;
};
// This is an operator preflight, not proof of actor entitlement or fixture identity.
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}
const canonical = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
function validTime(s: string) { const ms = Date.parse(s); assert(Number.isFinite(ms) && new Date(ms).toISOString() === s, "INVALID_TIME"); return ms; }
function uniqueIds(ids: readonly string[]) { return ids.every(canonical) && new Set(ids).size === ids.length; }
export function buildWishQaProvisionPlan(input: ProvisionInput) {
  assert(input.environment === "staging" && input.centerId === WISH_QA_CENTER, "WRONG_ENV_OR_CENTER");
  assert(canonical(input.actorUserId), "INVALID_ACTOR");
  assert(input.targets.length === 2 && uniqueIds(input.targets.map(t => t.userId)) &&
    input.targets.every(t => t.userId !== input.actorUserId && uniqueIds(t.existingAssignmentIds)), "INVALID_TARGETS");
  assert(uniqueIds(input.targets.flatMap(t => [...t.existingAssignmentIds])), "DUPLICATE_EXISTING_ASSIGNMENT");
  const start = validTime(input.now), end = validTime(input.effectiveUntil);
  assert(end > start && end - start <= 2 * 60 * 60 * 1000, "EXPIRY_OUT_OF_BOUNDS");
  return WISH_QA_ROLES.map(role => {
    const targets = input.targets.filter(t => t.kind === role.kind);
    assert(targets.length === 1, "TARGET_KIND_MISMATCH");
    assert(!input.existingRoles.some(r => r.roleKey.toLowerCase() === role.roleKey), "ROLE_ALREADY_EXISTS_RECONCILE");
    assert(role.permissionKeys.every(k => input.materializedKeys.includes(k)), "PERMISSION_NOT_MATERIALIZED");
    return {
      kind: role.kind,
      create: {roleKey: role.roleKey, displayName: role.displayName, description: "PAP-2189 temporary Staging Wish QA", permissionKeys: [...role.permissionKeys]},
      assignment: {userId: targets[0]!.userId, scopeType: "CENTER" as const, scopeId: WISH_QA_CENTER, effectiveFrom: input.now, effectiveUntil: input.effectiveUntil},
      preserveAssignmentIds: [...targets[0]!.existingAssignmentIds].sort(),
    };
  });
}
export type WishQaPlan = ReturnType<typeof buildWishQaProvisionPlan>;
type ActualRole = { id: string; roleKey: string; roleType: string; status: string; permissionKeys: readonly string[] };
type ActualAssignment = { id: string; userId: string; roleId: string; scopeType: string; scopeId: string | null; status: string; effectiveFrom: string; effectiveUntil: string | null };
type CreatedReceipt = { kind: Kind; roleId: string; assignmentId: string };
const equal = (a: readonly string[], b: readonly string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
export function buildWishQaCleanupPlan(plan: WishQaPlan, receipts: readonly CreatedReceipt[], roles: readonly ActualRole[], assignments: readonly ActualAssignment[]) {
  assert(plan.length === 2 && receipts.length === 2 && uniqueIds(receipts.map(r=>r.roleId)) && uniqueIds(receipts.map(r=>r.assignmentId)), "RECEIPT_INVALID");
  return WISH_QA_ROLES.map(expected => {
    const lines = plan.filter(p=>p.kind===expected.kind), matches=receipts.filter(r=>r.kind===expected.kind);
    assert(lines.length===1 && matches.length===1, "RECEIPT_KIND_MISMATCH");
    const p=lines[0]!, r=matches[0]!;
    assert(p.create.roleKey===expected.roleKey && equal(p.create.permissionKeys,expected.permissionKeys) &&
      p.assignment.scopeType==="CENTER" && p.assignment.scopeId===WISH_QA_CENTER &&
      canonical(p.assignment.userId) && !p.preserveAssignmentIds.includes(r.assignmentId), "PLAN_SCOPE_CHANGED");
    const role=roles.filter(x=>x.id===r.roleId), own=assignments.filter(x=>x.id===r.assignmentId);
    assert(role.length===1 && role[0]!.roleType==="custom" && role[0]!.status==="active" &&
      role[0]!.roleKey===expected.roleKey && equal(role[0]!.permissionKeys,expected.permissionKeys), "ROLE_DRIFT");
    assert(own.length===1 && own[0]!.roleId===r.roleId && own[0]!.userId===p.assignment.userId &&
      own[0]!.scopeType==="CENTER" && own[0]!.scopeId===WISH_QA_CENTER && own[0]!.status==="active" &&
      own[0]!.effectiveUntil===p.assignment.effectiveUntil && own[0]!.effectiveFrom===p.assignment.effectiveFrom, "ASSIGNMENT_DRIFT");
    assert(assignments.filter(x=>x.roleId===r.roleId && x.status==="active").length===1, "UNEXPECTED_ROLE_ASSIGNMENT");
    assert(p.preserveAssignmentIds.every(id=>assignments.some(x=>x.id===id && x.userId===p.assignment.userId)), "ORIGINAL_ASSIGNMENT_MISSING");
    return {kind: expected.kind, removeAssignmentId:r.assignmentId, archiveRoleId:r.roleId};
  });
}
