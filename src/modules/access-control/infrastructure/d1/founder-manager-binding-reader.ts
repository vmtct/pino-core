// PAP-2009 / PLT-ACCESS. Candidate read adapter; not yet connected to AccessRepository.
// Only an explicitly admitted canonical role assignment can supply inherited grants.
import { parseCanonicalId, type CanonicalId } from "../../../../platform/ids/canonical-id";
import { getPermissionDefinition } from "../../domain/permission-registry";
import type { EffectiveGrant } from "../../domain/types";

interface BindingRow {
  role_id: string;
  role_key: string;
  permission_key: string;
  center_id: string;
}

export async function readFounderManagerCenterGrants(
  db: D1Database,
  userId: CanonicalId<"access_user">,
  at: string,
): Promise<EffectiveGrant[]> {
  // One SQL snapshot: current active Founder, explicit admitted assignment,
  // current role permissions, and current active Centers. No name/email lookup.
  const rows = await db.prepare(`
    SELECT r.id AS role_id, r.role_key, p.permission_key, c.id AS center_id
    FROM access_founder_manager_bindings b
    JOIN access_users u ON u.id=b.founder_user_id AND u.status='active'
    JOIN access_bootstrap_state boot ON boot.founder_user_id=u.id
    JOIN access_role_assignments a ON a.id=b.manager_assignment_id
      AND a.user_id=u.id AND a.status='active'
      AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.effective_from<=?2 AND (a.effective_until IS NULL OR a.effective_until>?2)
    JOIN access_roles r ON r.id=a.role_id AND r.id=b.manager_role_id
      AND r.role_type='custom' AND r.status='active'
    JOIN access_role_permissions rp ON rp.role_id=r.id
    JOIN access_permissions p ON p.id=rp.permission_id
    CROSS JOIN centers c
    WHERE b.founder_user_id=?1 AND b.status='active' AND c.status='active'
      AND EXISTS (
        SELECT 1 FROM access_role_assignments f
        JOIN access_roles fr ON fr.id=f.role_id
        WHERE f.user_id=u.id AND f.role_id=boot.founder_role_id
          AND f.status='active' AND fr.status='active' AND fr.role_type='system'
          AND fr.role_key='founder' AND f.scope_type='GLOBAL' AND f.scope_id IS NULL
          AND f.effective_from<=?2 AND (f.effective_until IS NULL OR f.effective_until>?2)
      )
    ORDER BY p.permission_key,c.id
  `).bind(userId,at).all<BindingRow>();
  const grants: EffectiveGrant[] = [];
  for (const row of rows.results) {
    const definition = getPermissionDefinition(row.permission_key);
    if (!definition || definition.contextualPolicy !== null ||
      definition.allowedScopes.length !== 1 || definition.allowedScopes[0] !== "CENTER") continue;
    grants.push({
      roleId:parseCanonicalId<"access_role">(row.role_id),roleKey:row.role_key,
      roleType:"custom",scopeType:"CENTER",scopeId:parseCanonicalId<"center">(row.center_id),
      permissionKey:definition.key,surfaceApplicability:definition.surfaceApplicability,
      contextualPolicy:definition.contextualPolicy,
    });
  }
  return grants;
}
