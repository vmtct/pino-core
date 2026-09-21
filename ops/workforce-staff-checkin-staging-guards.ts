export interface StaffCheckinRoleAssignment {
  role_id: string;
  scope_type: string;
  scope_id: string | null;
}

export function assertDedicatedActorAuthorityIsolated(
  active: StaffCheckinRoleAssignment[],
  roleId: string,
  centerId: string,
): void {
  const exact = active.filter(row => row.role_id === roleId && row.scope_type === "CENTER" && row.scope_id === centerId);
  const drift = active.filter(row => row.role_id !== roleId || row.scope_type !== "CENTER" || row.scope_id !== centerId);
  if (drift.length !== 0) throw new Error("STAGING_STAFF_CHECKIN_DEDICATED_ACTOR_AUTHORITY_DRIFT");
  if (exact.length > 1) throw new Error("STAGING_STAFF_CHECKIN_ROLE_ASSIGNMENT_AMBIGUOUS");
}
