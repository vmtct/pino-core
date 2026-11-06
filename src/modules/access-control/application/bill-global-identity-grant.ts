// PAP-1539 / PAP-1362 / PLT-BILL-HO.
// Read-only independent HO GLOBAL identity authorization proof.
// IMPORTANT: AccessRepository.listEffectiveGrants synthesizes every registry
// permission for an active system Founder GLOBAL role. This protected PII check
// MUST NOT rely on that synthesized entitlement.
//
// This narrow query only accepts an explicit permission membership on an
// independently assigned active custom GLOBAL role, AND a separately valid
// system Founder GLOBAL assignment for the same active user. It never writes
// role grants, adds permissions or discloses PII. Absent registry/grant => false.
// Consumer must still verify authenticated actor, Bill/guardian/Center links
// and financial billing.view separately before returning names.

import type {CanonicalId} from "../../../platform/ids/canonical-id";

export const BILL_GLOBAL_IDENTITY_PERMISSION = "identity.bill_subject.global_view" as const;

export class BillGlobalIdentityGrantReader {
  private readonly db:D1Database;
  constructor(db:D1Database) { this.db=db; }

  async hasIndependentFounderGlobalGrant(
    userId:CanonicalId<"access_user">, at:string,
  ):Promise<boolean> {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(at) ||
      !Number.isFinite(Date.parse(at))) return false;

    const record=await this.db.prepare(`
      SELECT 1 authorized
      FROM access_users u
      WHERE u.id = ? AND u.status = 'active'
        AND EXISTS (
          SELECT 1
          FROM access_role_assignments founder_assignment
          JOIN access_roles founder_role ON founder_role.id = founder_assignment.role_id
          WHERE founder_assignment.user_id = u.id
            AND founder_assignment.status = 'active'
            AND founder_role.status = 'active'
            AND founder_role.role_key = 'founder'
            AND founder_role.role_type = 'system'
            AND founder_assignment.scope_type = 'GLOBAL'
            AND founder_assignment.scope_id IS NULL
            AND founder_assignment.effective_from <= ?
            AND (founder_assignment.effective_until IS NULL OR founder_assignment.effective_until > ?)
        )
        AND EXISTS (
          SELECT 1
          FROM access_role_assignments identity_assignment
          JOIN access_roles identity_role ON identity_role.id = identity_assignment.role_id
          JOIN access_role_permissions rp ON rp.role_id = identity_role.id
          JOIN access_permissions p ON p.id = rp.permission_id
          WHERE identity_assignment.user_id = u.id
            AND identity_assignment.status = 'active'
            AND identity_role.status = 'active'
            AND identity_role.role_type = 'custom'
            AND identity_assignment.scope_type = 'GLOBAL'
            AND identity_assignment.scope_id IS NULL
            AND identity_assignment.effective_from <= ?
            AND (identity_assignment.effective_until IS NULL OR identity_assignment.effective_until > ?)
            AND p.permission_key = ?
        )
      LIMIT 1
    `).bind(userId,at,at,at,at,BILL_GLOBAL_IDENTITY_PERMISSION)
      .first<{authorized:number}>();
    return record?.authorized === 1;
  }
}
