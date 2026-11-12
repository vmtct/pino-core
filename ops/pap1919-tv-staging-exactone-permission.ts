// PAP-1919 / Epic PAP-650 PNR-TV — Standing Founder-approved Staging ACL-testing exact-one permission identity.
// PAP-1892 Student and Avatar permissions already admitted. Never run a generic registry sync.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { createAuditEvent } from "../src/platform/audit/audit-factory";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { permissionRegistryRevision } from "../src/modules/access-control/application/permission-registry-revision";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const STAGING_DATABASE_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const ADMISSION = "RECONCILE_PAP1919_STAGING_EXACT_ONE_TV_PUBLISHED_VIEW_IDENTITY_ONLY";
const PARENT_PENDING_KEY = "identity.parent.center_membership.edit";
const TV_KEY = "pinoria.tv.published.view";
const ADMITTED_AVATAR_KEY = "pinoria.self.nickname.manage";
const ADMITTED_STUDENT_KEY = "student.intake.create_center";
const REQUIRED_MISSING = Object.freeze([PARENT_PENDING_KEY, TV_KEY].sort());

function assert(value: unknown, reason: string): asserts value {
  if (!value) throw new Error("PAP1919_" + reason);
}

function sortedUnique(keys: readonly string[], label: string): string[] {
  assert(keys.every(k => typeof k === "string" && k.length > 0), label + "_INVALID");
  const sorted = [...keys].sort();
  assert(new Set(sorted).size === sorted.length, label + "_DUPLICATE");
  return sorted;
}

/** TV-only insert while distinct Parent exact-one admission is still pending. */
export function validateExactTvDelta(sourceKeys: readonly string[], persistedKeys: readonly string[]): readonly string[] {
  const source = sortedUnique(sourceKeys, "SOURCE");
  const persisted = sortedUnique(persistedKeys, "PERSISTED");
  const sourceSet = new Set(source), persistedSet = new Set(persisted);
  assert(sourceSet.has(TV_KEY) && sourceSet.has(PARENT_PENDING_KEY)
    && sourceSet.has(ADMITTED_AVATAR_KEY) && sourceSet.has(ADMITTED_STUDENT_KEY), "REQUIRED_SOURCE_KEYS_MISSING");
  assert(persisted.every(k => sourceSet.has(k)), "UNKNOWN_PERSISTED_KEY");
  const missing = source.filter(k => !persistedSet.has(k));
  assert(JSON.stringify(missing) === JSON.stringify(REQUIRED_MISSING), "UNEXPECTED_MISSING_SET:" + JSON.stringify(missing));
  assert(!persistedSet.has(TV_KEY) && !persistedSet.has(PARENT_PENDING_KEY)
    && persistedSet.has(ADMITTED_AVATAR_KEY) && persistedSet.has(ADMITTED_STUDENT_KEY), "TV_OR_PARENT_ALREADY_PRESENT_OR_PRIOR_KEYS_MISSING");
  return [TV_KEY];
}

async function readKeys(db: D1Database): Promise<string[]> {
  const result = await db.prepare("SELECT permission_key FROM access_permissions ORDER BY permission_key").all<{permission_key: string}>();
  return result.results.map(row => row.permission_key);
}

async function count(db: D1Database, sql: string): Promise<number> {
  const row = await db.prepare(sql).first<{total: number}>();
  assert(row && Number.isSafeInteger(row.total), "COUNT_READBACK_FAILED");
  return row.total;
}

export async function run(): Promise<void> {
  assert(process.env.PAP1919_STAGING_PERMISSION_ADMISSION === ADMISSION, "TEST_ACL_ADMISSION_NOT_AUTHORIZED");
  assert(process.env.PINO_TARGET_ENV === "staging", "STAGING_ONLY");
  const sha = process.env.CORE_SHA;
  assert(sha && /^[0-9a-f]{40}$/.test(sha), "EXACT_MAIN_SHA_REQUIRED");
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  assert(token, "STAGING_D1_WRITE_TOKEN_REQUIRED");

  const db = createD1RestDatabase({accountId: ACCOUNT_ID, databaseId: STAGING_DATABASE_ID, token});
  const definition = PERMISSION_REGISTRY.find(p => p.key === TV_KEY);
  assert(definition, "TV_SOURCE_NOT_DEFINED");
  assert(definition.surfaceApplicability === "TOS" && definition.accessKind === "read", "TV_SOURCE_MISMATCH");
  assert(definition.allowedScopes.length === 1 && definition.allowedScopes[0] === "CENTER", "CENTER_ONLY_SCOPE_REQUIRED");

  const sourceKeys = PERMISSION_REGISTRY.map(p => p.key);
  assert(sourceKeys.length === 170, "SOURCE_REGISTRY_COUNT_CHANGED");
  const before = await readKeys(db);
  validateExactTvDelta(sourceKeys, before);
  assert(before.length === 168, "STAGING_PERSISTED_COUNT_CHANGED");
  const [grantsBefore, assignmentsBefore, revisionsBefore, auditsBefore] = await Promise.all([
    count(db, "SELECT COUNT(*) AS total FROM access_role_permissions"),
    count(db, "SELECT COUNT(*) AS total FROM access_role_assignments"),
    count(db, "SELECT COUNT(*) AS total FROM access_permission_registry_revisions"),
    count(db, "SELECT COUNT(*) AS total FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'"),
  ]);

  const ctx = createRequestContext("staging");
  const at = new Date().toISOString();
  // The intermediate 169-key revision differs from future full 170-key Parent admission.
  const revision = await permissionRegistryRevision(PERMISSION_REGISTRY.filter(p => p.key !== PARENT_PENDING_KEY));
  const permissionId = createCanonicalId<"access_permission">();
  const insert = db.prepare(`
    INSERT INTO access_permissions (
      id, permission_key, domain, display_label, description, access_kind,
      surface_applicability, allowed_scopes_json, contextual_policy, created_at, updated_at
    )
    SELECT CASE WHEN (SELECT COUNT(*) FROM access_permissions) = ?
      AND EXISTS (SELECT 1 FROM access_permissions WHERE permission_key = ?)
      AND EXISTS (SELECT 1 FROM access_permissions WHERE permission_key = ?)
      AND NOT EXISTS (SELECT 1 FROM access_permissions WHERE permission_key = ?)
      AND NOT EXISTS (SELECT 1 FROM access_permissions WHERE permission_key = ?)
      THEN ? ELSE 'PAP1919_ABORT_INVALID_CANONICAL_ID' END,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
  `).bind(
    before.length, ADMITTED_AVATAR_KEY, ADMITTED_STUDENT_KEY, TV_KEY, PARENT_PENDING_KEY, permissionId,
    definition.key, definition.domain, definition.displayLabel, definition.description,
    definition.accessKind, definition.surfaceApplicability, JSON.stringify(definition.allowedScopes),
    definition.contextualPolicy, at, at,
  );
  const revisionInsert = db.prepare(`
    INSERT INTO access_permission_registry_revisions (
      registry_revision, source_definition_count, previous_persisted_count,
      new_persisted_count, added_keys_json, reconciled_at, reconciled_request_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(revision, sourceKeys.length, before.length, before.length + 1, JSON.stringify([TV_KEY]), at, ctx.requestId);
  const event = createAuditEvent(ctx, "ACCESS_PERMISSION_REGISTRY_CHANGED",
    "access_permission_registry", null, {
      registryRevision: revision,
      addedKeys: [TV_KEY],
      authority: "PAP1919_STAGING_EXACT_ONE_TV_PUBLISHED_VIEW_IDENTITY_ONLY",
      sourceSha: sha,
      tvPermissionAdded: true, parentPermissionStillPending: true, avatarPermissionPreserved: true, studentPermissionPreserved: true,
      roleGrantsPerformed: false,
    }, {type: "system", id: null}, at);
  const audit = new AuditRepository(db).prepareAppend(event);
  // D1 batch is atomic. No ON CONFLICT DO NOTHING: duplicate/race fails closed.
  const results = await new D1AtomicWriter(db).commit([insert, revisionInsert, audit]);
  assert(results.length === 3 && results.every(r => r.meta?.changes === 1), "ATOMIC_BATCH_CHANGES_NOT_EXACT_ONE_EACH");

  const after = await readKeys(db);
  const newKeys = after.filter(k => !before.includes(k)).sort();
  const [grantsAfter, assignmentsAfter, revisionsAfter, auditsAfter] = await Promise.all([
    count(db, "SELECT COUNT(*) AS total FROM access_role_permissions"),
    count(db, "SELECT COUNT(*) AS total FROM access_role_assignments"),
    count(db, "SELECT COUNT(*) AS total FROM access_permission_registry_revisions"),
    count(db, "SELECT COUNT(*) AS total FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'"),
  ]);
  const ownRevision = await db.prepare(
    "SELECT registry_revision, added_keys_json FROM access_permission_registry_revisions WHERE reconciled_request_id=?"
  ).bind(ctx.requestId).first<{registry_revision:string;added_keys_json:string}>();
  const ownAudit = await db.prepare(
    "SELECT id, payload_json FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' AND request_id=?"
  ).bind(ctx.requestId).first<{id:string;payload_json:string}>();
  assert(JSON.stringify(newKeys) === JSON.stringify([TV_KEY]), "EXACT_ONE_KEY_READBACK_FAILED");
  assert(after.includes(ADMITTED_AVATAR_KEY), "AVATAR_KEY_MISSING");
  assert(after.includes(ADMITTED_STUDENT_KEY), "STUDENT_KEY_MISSING");
  assert(!after.includes(PARENT_PENDING_KEY), "PARENT_PERMISSION_UNEXPECTEDLY_PRESENT");
  assert(grantsAfter === grantsBefore && assignmentsAfter === assignmentsBefore, "ROLE_OR_ASSIGNMENT_CHANGED");
  assert(revisionsAfter === revisionsBefore + 1 && auditsAfter === auditsBefore + 1, "REVISION_OR_AUDIT_COUNT_INVALID");
  assert(ownRevision?.registry_revision === revision
    && JSON.stringify(JSON.parse(ownRevision.added_keys_json)) === JSON.stringify([TV_KEY]),
    "OWN_REVISION_READBACK_FAILED");
  assert(ownAudit?.id && (JSON.parse(ownAudit.payload_json) as {authority?: string}).authority === "PAP1919_STAGING_EXACT_ONE_TV_PUBLISHED_VIEW_IDENTITY_ONLY",
    "OWN_AUDIT_READBACK_FAILED");

  console.log(JSON.stringify({
    outcome: "PASS", jiraTask: "PAP-1919", epic: "PAP-650", sourceSha: sha,
    beforeCount: before.length, afterCount: after.length,
    addedKeys: newKeys, tvPermissionAdded: true, parentPermissionStillPending: true, avatarPermissionPreserved: true, studentPermissionPreserved: true,
    roleGrantsUnchanged: true, assignmentsUnchanged: true,
    revisionsDelta: revisionsAfter - revisionsBefore, registryAuditsDelta: auditsAfter - auditsBefore,
    registryRevision: revision, auditEventId: ownAudit.id, requestId: ctx.requestId,
    productionMutation: false,
  }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(error => {
    console.error(JSON.stringify({
      task: "PAP-1919", outcome: "FAIL_SAFE_OR_READBACK_UNVERIFIED",
      reason: error instanceof Error ? error.message.slice(0, 420) : "UNKNOWN_ERROR",
      instruction: "Inspect Staging D1 and audit before any retry; NEVER infer rollback.",
    }));
    process.exitCode = 1;
  });
}
