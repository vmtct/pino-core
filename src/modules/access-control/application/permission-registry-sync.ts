import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { PERMISSION_REGISTRY } from "../domain/permission-registry";
import { permissionRegistryRevision } from "./permission-registry-revision";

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

interface RegistryRevisionRow {
  registry_revision: string;
}

interface CandidatePermission {
  id: string;
  definition: (typeof PERMISSION_REGISTRY)[number];
}

export async function ensurePermissionRegistry(db: D1Database, context: RequestContext): Promise<void> {
  const revision = await permissionRegistryRevision();
  const [permissions, claimed] = await Promise.all([
    db.prepare(`
      SELECT permission_key, domain, display_label, description, access_kind,
             surface_applicability, allowed_scopes_json, contextual_policy
      FROM access_permissions
    `).all<PermissionRow>(),
    db.prepare(`
      SELECT registry_revision
      FROM access_permission_registry_revisions
      WHERE registry_revision = ?
    `).bind(revision).first<RegistryRevisionRow>(),
  ]);
  const canonical = new Map(PERMISSION_REGISTRY.map((definition) => [definition.key, definition]));
  const existing = new Map(permissions.results.map((row) => [row.permission_key, row]));

  for (const row of permissions.results) {
    const definition = canonical.get(row.permission_key);
    if (!definition) registryConflict(row.permission_key);
    if (matches(row, definition)) continue;
    if (isApprovedMetadataTransition(row, definition)) {
      await applyApprovedMetadataTransition(db, context, row, definition, revision);
      row.display_label = definition.displayLabel;
      row.description = definition.description;
      row.surface_applicability = definition.surfaceApplicability;
      continue;
    }
    registryConflict(row.permission_key);
  }

  const missing = PERMISSION_REGISTRY.filter((definition) => !existing.has(definition.key));
  if (claimed) {
    if (missing.length > 0) registryConflict(missing[0]!.key);
    return;
  }

  if (missing.length === 0) {
    await claimObservedRevision(db, context, revision, permissions.results.length);
    return;
  }

  const candidates: CandidatePermission[] = missing.map((definition) => ({
    id: createCanonicalId<"access_permission">(),
    definition,
  }));
  const at = new Date().toISOString();
  const statements = candidates.map(({ id, definition }) => db.prepare(`
    INSERT INTO access_permissions (
      id, permission_key, domain, display_label, description, access_kind,
      surface_applicability, allowed_scopes_json, contextual_policy, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(permission_key) DO NOTHING
  `).bind(
    id,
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
  statements.push(prepareRevisionClaim(db, context, revision, candidates, at));
  statements.push(prepareRegistryAudit(db, context, revision, at));
  await new D1AtomicWriter(db).commit(statements);

  const reconciled = await db.prepare(`
    SELECT registry_revision
    FROM access_permission_registry_revisions
    WHERE registry_revision = ?
  `).bind(revision).first<RegistryRevisionRow>();
  if (!reconciled) registryConflict(missing[0]!.key);
}

async function claimObservedRevision(
  db: D1Database,
  context: RequestContext,
  revision: string,
  persistedCount: number,
): Promise<void> {
  await db.prepare(`
    INSERT INTO access_permission_registry_revisions (
      registry_revision, source_definition_count, previous_persisted_count,
      new_persisted_count, added_keys_json, reconciled_at, reconciled_request_id
    ) VALUES (?, ?, ?, ?, '[]', ?, ?)
    ON CONFLICT(registry_revision) DO NOTHING
  `).bind(revision, PERMISSION_REGISTRY.length, persistedCount, persistedCount, new Date().toISOString(), context.requestId).run();
}

function prepareRevisionClaim(
  db: D1Database,
  context: RequestContext,
  revision: string,
  candidates: readonly CandidatePermission[],
  at: string,
): D1PreparedStatement {
  const candidateIds = candidates.map((candidate) => candidate.id);
  const candidateIdsJson = JSON.stringify(candidateIds);
  return db.prepare(`
    INSERT INTO access_permission_registry_revisions (
      registry_revision, source_definition_count, previous_persisted_count,
      new_persisted_count, added_keys_json, reconciled_at, reconciled_request_id
    )
    SELECT ?, ?,
      (SELECT COUNT(*) FROM access_permissions) -
        (SELECT COUNT(*) FROM access_permissions WHERE id IN (SELECT value FROM json_each(?))),
      (SELECT COUNT(*) FROM access_permissions),
      json((
        SELECT json_group_array(permission_key)
        FROM (
          SELECT permission.permission_key
          FROM json_each(?) AS candidate
          JOIN access_permissions AS permission ON permission.id = candidate.value
          ORDER BY CAST(candidate.key AS INTEGER)
          LIMIT -1
        )
      )),
      ?, ?
    WHERE EXISTS (SELECT 1 FROM access_permissions WHERE id IN (SELECT value FROM json_each(?)))
    ON CONFLICT(registry_revision) DO NOTHING
  `).bind(
    revision,
    PERMISSION_REGISTRY.length,
    candidateIdsJson,
    candidateIdsJson,
    at,
    context.requestId,
    candidateIdsJson,
  );
}

function prepareRegistryAudit(
  db: D1Database,
  context: RequestContext,
  revision: string,
  at: string,
): D1PreparedStatement {
  const event = createAuditEvent(
    context,
    "ACCESS_PERMISSION_REGISTRY_CHANGED",
    "access_permission_registry",
    null,
    {},
    { type: "system", id: null },
    at,
  );
  return db.prepare(`
    INSERT INTO audit_events (
      id, occurred_at, request_id, actor_type, actor_id, action,
      subject_type, subject_id, outcome, environment, payload_json, schema_version
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      json_object(
        'registryRevision', registry_revision,
        'previousPersistedCount', previous_persisted_count,
        'newPersistedCount', new_persisted_count,
        'addedKeys', json(added_keys_json),
        'mode', 'additive-sync'
      ),
      ?
    FROM access_permission_registry_revisions
    WHERE registry_revision = ? AND reconciled_request_id = ?
      AND json_array_length(added_keys_json) > 0
  `).bind(
    event.id,
    event.occurredAt,
    event.requestId,
    event.actorType,
    event.actorId,
    event.action,
    event.subjectType,
    event.subjectId,
    event.outcome,
    event.environment,
    event.schemaVersion,
    revision,
    context.requestId,
  );
}

const LEGACY_WARDROBE_VIEW_DESCRIPTION = "View learner-owned wearable variants and the current five-slot Pinoria loadout within Center scope.";
const LEGACY_STUDENT_PROFILE_MANAGE_LABEL = "Manage student identity";
const LEGACY_STUDENT_PROFILE_MANAGE_DESCRIPTION = "Create canonical Student identity with Parent contact and Guardian relationship from the private BO intake surface.";
const STUDENT_INTAKE_MANAGE_LABEL = "Manage student intake identity";
const STUDENT_INTAKE_MANAGE_DESCRIPTION = "Create a canonical BO Student Intake and neutralize that exact intake lifecycle by archiving its Student, ending its intake Guardian, and conditionally retiring only the exact intake-created Parent contact when dependency guards prove it safe.";

function isApprovedMetadataTransition(row: PermissionRow, definition: (typeof PERMISSION_REGISTRY)[number]): boolean {
  const stable = row.domain === definition.domain
    && row.access_kind === definition.accessKind
    && row.allowed_scopes_json === JSON.stringify(definition.allowedScopes)
    && row.contextual_policy === definition.contextualPolicy;
  const feedSurface = row.permission_key === "pinoria.companion.feed"
    && row.display_label === definition.displayLabel
    && row.surface_applicability === "TOS"
    && definition.surfaceApplicability === "BOTH"
    && row.description === definition.description;
  const wardrobeDescription = row.permission_key === "pinoria.wardrobe.view"
    && row.display_label === definition.displayLabel
    && row.description === LEGACY_WARDROBE_VIEW_DESCRIPTION
    && definition.description === "View learner-owned wearable variants and the current eight-slot Pinoria loadout within Center scope."
    && row.surface_applicability === definition.surfaceApplicability;
  const studentIntakeMetadata = row.permission_key === "student.profile.manage"
    && row.display_label === LEGACY_STUDENT_PROFILE_MANAGE_LABEL
    && row.description === LEGACY_STUDENT_PROFILE_MANAGE_DESCRIPTION
    && definition.displayLabel === STUDENT_INTAKE_MANAGE_LABEL
    && definition.description === STUDENT_INTAKE_MANAGE_DESCRIPTION
    && row.surface_applicability === definition.surfaceApplicability;
  return stable && (feedSurface || wardrobeDescription || studentIntakeMetadata);
}

async function applyApprovedMetadataTransition(
  db: D1Database,
  context: RequestContext,
  row: PermissionRow,
  definition: (typeof PERMISSION_REGISTRY)[number],
  revision: string,
): Promise<void> {
  const at = new Date().toISOString();
  const wardrobeDescription = row.permission_key === "pinoria.wardrobe.view"
    && row.description === LEGACY_WARDROBE_VIEW_DESCRIPTION;
  const studentIntakeMetadata = row.permission_key === "student.profile.manage"
    && row.display_label === LEGACY_STUDENT_PROFILE_MANAGE_LABEL
    && row.description === LEGACY_STUDENT_PROFILE_MANAGE_DESCRIPTION;
  const field = studentIntakeMetadata ? "displayLabel+description" : wardrobeDescription ? "description" : "surfaceApplicability";
  const from = studentIntakeMetadata
    ? { displayLabel: row.display_label, description: row.description }
    : wardrobeDescription ? row.description : row.surface_applicability;
  const to = studentIntakeMetadata
    ? { displayLabel: definition.displayLabel, description: definition.description }
    : wardrobeDescription ? definition.description : definition.surfaceApplicability;
  const event = createAuditEvent(
    context,
    "ACCESS_PERMISSION_REGISTRY_CHANGED",
    "access_permission_registry",
    null,
    { permissionKey: row.permission_key, field, from, to, registryRevision: revision, mode: "approved-metadata-transition" },
    { type: "system", id: null },
    at,
  );
  const transition = studentIntakeMetadata
    ? db.prepare(`UPDATE access_permissions SET display_label=?,description=?,updated_at=? WHERE permission_key=? AND display_label=? AND description=? AND domain=? AND access_kind=? AND surface_applicability=? AND allowed_scopes_json=? AND contextual_policy IS ?`).bind(
      definition.displayLabel, definition.description, at, row.permission_key, row.display_label, row.description, row.domain, row.access_kind, row.surface_applicability, row.allowed_scopes_json, row.contextual_policy,
    )
    : wardrobeDescription
      ? db.prepare(`UPDATE access_permissions SET description=?,updated_at=? WHERE permission_key=? AND description=? AND domain=? AND display_label=? AND access_kind=? AND surface_applicability=? AND allowed_scopes_json=? AND contextual_policy IS ?`).bind(
        definition.description, at, row.permission_key, row.description, row.domain, row.display_label, row.access_kind, row.surface_applicability, row.allowed_scopes_json, row.contextual_policy,
      )
      : db.prepare(`UPDATE access_permissions SET surface_applicability=?,updated_at=? WHERE permission_key=? AND surface_applicability=? AND domain=? AND display_label=? AND description=? AND access_kind=? AND allowed_scopes_json=? AND contextual_policy IS ?`).bind(
        definition.surfaceApplicability, at, row.permission_key, row.surface_applicability, row.domain, row.display_label, row.description, row.access_kind, row.allowed_scopes_json, row.contextual_policy,
      );
  const results = await new D1AtomicWriter(db).commit([
    transition,
    db.prepare(`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1`).bind(
      event.id,event.occurredAt,event.requestId,event.actorType,event.actorId,event.action,event.subjectType,event.subjectId,event.outcome,event.environment,JSON.stringify(event.payload),event.schemaVersion,
    ),
  ]);
  if (Number(results[0]?.meta.changes ?? 0) === 1) return;
  const current = await db.prepare(`SELECT permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy FROM access_permissions WHERE permission_key=?`).bind(row.permission_key).first<PermissionRow>();
  if (current && matches(current, definition)) return;
  registryConflict(row.permission_key);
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

function registryConflict(key: string): never {
  throw new DomainError({
    code: ErrorCode.AccessBootstrapConflict,
    message: `Canonical permission registry drift detected for ${key}`,
    category: "conflict",
    httpStatus: 409,
  });
}