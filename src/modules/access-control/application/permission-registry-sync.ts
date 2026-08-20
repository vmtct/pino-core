import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PERMISSION_REGISTRY } from "../domain/permission-registry";

interface PermissionRow {
  permission_key: string;
  domain: string;
  display_label: string;
  description: string;
  access_kind: string;
  surface_applicability: string;
  allowed_scopes_json: string;
  contextual_policy: string | null;
}

export async function ensurePermissionRegistry(db: D1Database, context: RequestContext): Promise<void> {
  const rows = await db.prepare(`
    SELECT permission_key, domain, display_label, description, access_kind,
           surface_applicability, allowed_scopes_json, contextual_policy
    FROM access_permissions
  `).all<PermissionRow>();
  const existing = new Map(rows.results.map((row) => [row.permission_key, row]));
  const missing = [];

  for (const definition of PERMISSION_REGISTRY) {
    const row = existing.get(definition.key);
    if (!row) {
      missing.push(definition);
      continue;
    }
    if (!matches(row, definition)) {
      throw new DomainError({
        code: ErrorCode.AccessBootstrapConflict,
        message: `Canonical permission registry drift detected for ${definition.key}`,
        category: "conflict",
        httpStatus: 409,
      });
    }
  }

  if (missing.length === 0) return;
  const at = new Date().toISOString();
  const statements: D1PreparedStatement[] = missing.map((definition) => db.prepare(`
    INSERT INTO access_permissions (
      id, permission_key, domain, display_label, description, access_kind,
      surface_applicability, allowed_scopes_json, contextual_policy, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(permission_key) DO NOTHING
  `).bind(
    createCanonicalId<"access_permission">(),
    definition.key,
    definition.domain,
    definition.displayLabel,
    definition.description,
    definition.accessKind,
    definition.surfaceApplicability,
    JSON.stringify(definition.allowedScopes),
    definition.contextualPolicy,
    at,
    at,
  ));
  statements.push(new AuditRepository(db).prepareAppend(createAuditEvent(
    context,
    "ACCESS_PERMISSION_REGISTRY_CHANGED",
    "access_permission_registry",
    null,
    { addedKeys: missing.map((definition) => definition.key), mode: "additive-sync" },
    { type: "system", id: null },
    at,
  )));
  await new D1AtomicWriter(db).commit(statements);
}

function matches(row: PermissionRow, definition: (typeof PERMISSION_REGISTRY)[number]): boolean {
  return row.domain === definition.domain
    && row.display_label === definition.displayLabel
    && row.description === definition.description
    && row.access_kind === definition.accessKind
    && row.surface_applicability === definition.surfaceApplicability
    && row.allowed_scopes_json === JSON.stringify(definition.allowedScopes)
    && row.contextual_policy === definition.contextualPolicy;
}
