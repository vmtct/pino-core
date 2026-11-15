// PAP-2009 / PLT-ACCESS. Bounded operational policy read adapter; requires the empty additive schema.
// Only an explicitly admitted role policy and permission ceiling can supply inherited grants.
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
  // Pre-0185 schema has no possible admitted binding. Preserve pre-existing
  // grants during migration rehearsal and expand-before-deploy rollout.
  // A partially installed schema is an error, not a silent fallback.
  const schema = await db.prepare(`
    SELECT name FROM sqlite_master WHERE type='table' AND name IN
      ('access_founder_manager_bindings','access_founder_manager_binding_permissions')
  `).all<{name:string}>();
  if (schema.results.length === 0) return [];
  if (schema.results.length !== 2) throw new Error("Founder Manager policy schema is incomplete");
  // One SQL snapshot: current active Founder, explicit admitted binding and ceiling,
  // current role permissions, and current active Centers. No name/email lookup.
  const rows = await db.prepare(`
    SELECT r.id AS role_id, r.role_key, p.permission_key, c.id AS center_id
    FROM access_founder_manager_bindings b
    JOIN access_users u ON u.id=b.founder_user_id AND u.status='active'
    JOIN access_bootstrap_state boot ON boot.founder_user_id=u.id
    JOIN access_roles r ON r.id=b.manager_role_id
      AND r.role_type='custom' AND r.status='active'
    JOIN access_role_permissions rp ON rp.role_id=r.id
    JOIN access_founder_manager_binding_permissions ceiling
      ON ceiling.founder_user_id=b.founder_user_id AND ceiling.permission_id=rp.permission_id
      AND ceiling.binding_revision=b.revision AND ceiling.manager_role_id=b.manager_role_id
    JOIN access_permissions p ON p.id=rp.permission_id
    CROSS JOIN centers c
    WHERE b.founder_user_id=?1 AND b.status='active' AND c.status='active'
      AND EXISTS (
        SELECT 1 FROM access_role_assignments f
        JOIN access_roles fr ON fr.id=f.role_id
        WHERE f.user_id=u.id AND f.role_id=boot.founder_role_id
          AND f.status='active' AND fr.status='active' AND fr.role_type='system'
          AND fr.role_key='founder' AND f.scope_type='GLOBAL' AND f.scope_id IS NULL
          AND f.effective_from<=?2 AND f.effective_until IS NULL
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
