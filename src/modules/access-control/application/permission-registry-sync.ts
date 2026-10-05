import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PERMISSION_REGISTRY } from "../domain/permission-registry";
import { permissionRegistryRevision } from "./permission-registry-revision";

interface PermissionKeyRow { permission_key: string }

/**
 * Append-only permission identity provisioning.
 *
 * Code owns permission semantics. Persisted metadata is a historical snapshot only:
 * it is never compared to source and is never updated here. Unknown persisted keys
 * remain inert tombstones so rollback/mixed-version deployments stay safe.
 *
 * Runtime request paths must not call this function; Production calls belong to the
 * release control plane. Tests/bootstrap may call it explicitly to materialize keys.
 */
export async function ensurePermissionRegistry(db: D1Database, context: RequestContext): Promise<void> {
  const permissions = await db.prepare(`SELECT permission_key FROM access_permissions`).all<PermissionKeyRow>();
  const existing = new Set(permissions.results.map((row) => row.permission_key));
  const missing = PERMISSION_REGISTRY.filter((definition) => !existing.has(definition.key));
  if (missing.length === 0) return;

  const at = new Date().toISOString();
  const revision = await permissionRegistryRevision();
  const candidates = missing.map((definition) => ({ id: createCanonicalId<"access_permission">(), definition }));
  const statements: D1PreparedStatement[] = candidates.map(({ id, definition }) => db.prepare(`
    INSERT INTO access_permissions (
      id, permission_key, domain, display_label, description, access_kind,
      surface_applicability, allowed_scopes_json, contextual_policy, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(permission_key) DO NOTHING
  `).bind(
    id, definition.key, definition.domain, definition.displayLabel, definition.description,
    definition.accessKind, definition.surfaceApplicability, JSON.stringify(definition.allowedScopes),
    definition.contextualPolicy, at, at,
  ));

  statements.push(db.prepare(`
    INSERT INTO access_permission_registry_revisions (
      registry_revision, source_definition_count, previous_persisted_count,
      new_persisted_count, added_keys_json, reconciled_at, reconciled_request_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(registry_revision) DO NOTHING
  `).bind(
    revision, PERMISSION_REGISTRY.length, permissions.results.length,
    permissions.results.length + candidates.length, JSON.stringify(candidates.map((candidate) => candidate.definition.key)),
    at, context.requestId,
  ));

  statements.push(new AuditRepository(db).prepareAppend(createAuditEvent(
    context,
    "ACCESS_PERMISSION_REGISTRY_CHANGED",
    "access_permission_registry",
    null,
    {
      registryRevision: revision,
      addedKeys: candidates.map((candidate) => candidate.definition.key),
      authority: "CODE_SEMANTICS_D1_IDENTITY_ONLY_V2",
    },
    { type: "system", id: null },
    at,
  )));

  await new D1AtomicWriter(db).commit(statements);
}
