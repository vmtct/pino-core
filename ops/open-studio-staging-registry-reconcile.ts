// PAP-1167: Founder-authorized, bounded Staging-only permission identity admission.
// This operation NEVER creates or updates roles, role permissions, or assignments.
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const STAGING_D1_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const ADMISSION = "RECONCILE_OPEN_STUDIO_STAGING_PERMISSION_IDENTITIES_ONLY";
const ALLOWED_KEYS = [
  "open_studio.walkin_pass.manage",
  "pinoria.item.manage",
  "pinoria.item.view",
] as const;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
assert(process.env.PINO_OPEN_STUDIO_STAGE_ADMISSION === ADMISSION, "OPEN_STUDIO_STAGING_ADMISSION_REQUIRED");
const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
assert(token, "STAGING_D1_WRITE_TOKEN_REQUIRED");

const sourceKeys = PERMISSION_REGISTRY.map((row) => row.key).sort();
assert(new Set(sourceKeys).size === sourceKeys.length, "DUPLICATE_SOURCE_PERMISSION_KEY");
assert(ALLOWED_KEYS.every((key) => sourceKeys.includes(key)), "OPEN_STUDIO_SOURCE_KEYS_NOT_PRESENT");
const db = createD1RestDatabase({ accountId: ACCOUNT_ID, databaseId: STAGING_D1_ID, token });

const readKeys = async () => (await db.prepare(
  "SELECT permission_key FROM access_permissions ORDER BY permission_key"
).all<{ permission_key: string }>()).results.map((row) => row.permission_key);
const count = async (sql: string) => {
  const row = await db.prepare(sql).first<{ total: number }>();
  assert(row && Number.isInteger(row.total), "COUNT_QUERY_INVALID");
  return row.total;
};
const grantsSql = "SELECT COUNT(*) AS total FROM access_role_permissions";
const assignmentsSql = "SELECT COUNT(*) AS total FROM access_role_assignments";
const auditSql = "SELECT COUNT(*) AS total FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED'";
const revisionSql = "SELECT COUNT(*) AS total FROM access_permission_registry_revisions";

const before = await readKeys();
const missing = sourceKeys.filter((key) => !before.includes(key));
assert(
  JSON.stringify(missing.sort()) === JSON.stringify([...ALLOWED_KEYS].sort()),
  `UNEXPECTED_STAGING_REGISTRY_DELTA:${JSON.stringify(missing)}`,
);
const grantsBefore = await count(grantsSql);
const assignmentsBefore = await count(assignmentsSql);
const auditBefore = await count(auditSql);
const revisionsBefore = await count(revisionSql);

const context = createRequestContext("staging");
await ensurePermissionRegistry(db, context);

const after = await readKeys();
const grantsAfter = await count(grantsSql);
const assignmentsAfter = await count(assignmentsSql);
const auditAfter = await count(auditSql);
const revisionsAfter = await count(revisionSql);
assert(
  JSON.stringify(after) === JSON.stringify([...new Set([...before, ...ALLOWED_KEYS])].sort()),
  "STAGING_PERMISSION_REGISTRY_READBACK_MISMATCH",
);
assert(grantsBefore === grantsAfter, "ROLE_PERMISSION_GRANTS_CHANGED_DURING_ADMISSION");
assert(assignmentsBefore === assignmentsAfter, "ROLE_ASSIGNMENTS_CHANGED_DURING_ADMISSION");
assert(auditAfter >= auditBefore + 1, "REGISTRY_AUDIT_NOT_PERSISTED");
assert(revisionsAfter >= revisionsBefore, "REGISTRY_REVISION_REGRESSED");
const ownAudit = await db.prepare(
  "SELECT id FROM audit_events WHERE action='ACCESS_PERMISSION_REGISTRY_CHANGED' AND request_id=?"
).bind(context.requestId).first<{ id: string }>();
assert(ownAudit?.id, "ADMISSION_AUDIT_REQUEST_NOT_FOUND");

console.log(JSON.stringify({
  result: "PASS", environment: "staging", operation: "permission_identity_only",
  addedKeys: [...ALLOWED_KEYS], beforeCount: before.length, afterCount: after.length,
  rolePermissionGrantsUnchanged: grantsAfter === grantsBefore,
  roleAssignmentsUnchanged: assignmentsAfter === assignmentsBefore,
  registryRevisionRowsBefore: revisionsBefore, registryRevisionRowsAfter: revisionsAfter,
  auditEventId: ownAudit.id, requestId: context.requestId,
  productionMutation: false, roleGrantsPerformed: false,
}));
