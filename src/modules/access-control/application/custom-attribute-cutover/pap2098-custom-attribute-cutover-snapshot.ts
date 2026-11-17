// PAP-2098 / PLT-ATTR: read-only snapshot candidate. No network, writer or CLI.
// A single statement captures the related facts consistently before plan validation.
import type { CutoverSnapshot } from "./pap2098-custom-attribute-cutover-plan";

export const CUTOVER_SNAPSHOT_SQL = `SELECT json_object(
    'environment','staging',
    'identities',json((SELECT json_group_array(json_object(
      'key',permission_key,'domain',domain,'accessKind',access_kind,
      'surfaceApplicability',surface_applicability,'allowedScopes',json(allowed_scopes_json),
      'contextualPolicy',contextual_policy)) FROM (SELECT * FROM access_permissions ORDER BY permission_key))),
    'legacyGrantRoleKeys',json((SELECT json_group_array(role_key) FROM (
      SELECT DISTINCT r.role_key FROM access_role_permissions rp
      JOIN access_permissions p ON p.id=rp.permission_id JOIN access_roles r ON r.id=rp.role_id
      WHERE p.permission_key IN ('identity.parent_custom_attribute.manage','student.custom_attribute.manage') ORDER BY r.role_key))),
    'role',json_object('id',r.id,'key',r.role_key,'type',r.role_type,'status',r.status,'updatedAt',r.updated_at,
      'permissionKeys',json((SELECT json_group_array(permission_key) FROM (
        SELECT p.permission_key FROM access_role_permissions rp JOIN access_permissions p ON p.id=rp.permission_id
        WHERE rp.role_id=r.id ORDER BY p.permission_key)))),
    'assignments',json((SELECT json_group_array(json_object(
      'id',a.id,'userId',a.user_id,'centerId',a.scope_id,'scopeType',a.scope_type,
      'centerKey',c.center_key,'status',a.status,'userStatus',u.status,'centerStatus',c.status,
      'effectiveFrom',a.effective_from,'effectiveUntil',a.effective_until))
      FROM access_role_assignments a JOIN access_users u ON u.id=a.user_id
      LEFT JOIN centers c ON c.id=a.scope_id WHERE a.role_id=r.id)),
    'founderBinding',json_object('founderUserId',b.founder_user_id,'managerRoleId',b.manager_role_id,
      'revision',b.revision,'status',b.status,
      'permissionKeys',json((SELECT json_group_array(permission_key) FROM (
        SELECT p.permission_key FROM access_founder_manager_binding_permissions bp JOIN access_permissions p ON p.id=bp.permission_id
        WHERE bp.founder_user_id=b.founder_user_id AND bp.manager_role_id=b.manager_role_id
        AND bp.binding_revision=b.revision ORDER BY p.permission_key))),
      'revision2Rows',(SELECT COUNT(*) FROM access_founder_manager_binding_permissions WHERE binding_revision=2))
  ) AS snapshot FROM access_roles r JOIN access_founder_manager_bindings b ON b.manager_role_id=r.id
  JOIN access_bootstrap_state bs ON bs.founder_user_id=b.founder_user_id AND bs.bootstrap_key='founder-v1'
  WHERE r.role_key='pino-center-manager-staging'`;
export async function readCutoverSnapshot(db: D1Database, environment: string): Promise<CutoverSnapshot> {
  if (environment !== "staging") throw new Error("PAP2098_STAGING_ONLY");
  const row = await db.prepare(CUTOVER_SNAPSHOT_SQL).first<{snapshot:string}>();
  if (!row?.snapshot) throw new Error("PAP2098_SNAPSHOT_MISSING");
  // The planner validates scope, role, keys, identity metadata and exact revision;
  // a missing/invalid JSON field fails closed there. Never accept this as auth evidence.
  return JSON.parse(row.snapshot) as CutoverSnapshot;
}
