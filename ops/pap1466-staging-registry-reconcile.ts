// PAP-1466 / SCH-STUDENT-MGMT — cross-Epic Staging permission identities ONLY.
// Founder approved the exact ten-key materialization scope on 2026-11-04.
// No grant, assignment, business-record, migration, runtime request or Production writer.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const STAGING_DATABASE_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const ADMISSION = "RECONCILE_PAP1466_STAGING_EXACT_TEN_PERMISSION_IDENTITIES_ONLY";

// Epic owners: PAP-1097 (4), PAP-435/PAP-1181 (1), PAP-1064 (2),
// PAP-1365 (1), PAP-1372 (2). Code definitions remain owned by each Epic.
export const APPROVED_MISSING_KEYS = Object.freeze([
  "pinoria.self.item.manage",
  "pinoria.self.item.view",
  "pinoria.self.loadout.manage",
  "pinoria.self.loadout.view",
  "identity.staging_affiliation_fixture.manage",
  "workforce.availability.registration.manage",
  "workforce.shift_template.ho_manage",
  "student.profile.edit",
  "operating_cycle.global_week.manage",
  "operating_cycle.global_week.lock",
].sort());

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error("PAP1466_" + message);
}

function sortedUnique(keys: readonly string[], label: string): string[] {
  assert(keys.every(key => typeof key === "string" && key.length > 0), label + "_INVALID_KEY");
  const unique = [...new Set(keys)].sort();
  assert(unique.length === keys.length, label + "_DUPLICATE_KEY");
  return unique;
}

export function validateExactStagingDelta(
  sourceKeys: readonly string[],
  persistedKeys: readonly string[],
): string[] {
  const source = sortedUnique(sourceKeys, "SOURCE");
  const persisted = sortedUnique(persistedKeys, "PERSISTED");
  const defined = new Set(source);
  const existing = new Set(persisted);
  assert(persisted.every(key => defined.has(key)), "UNKNOWN_PERSISTED_KEY");
  assert(APPROVED_MISSING_KEYS.every(key => defined.has(key)), "SOURCE_APPROVED_KEY_MISSING");
  const missing = source.filter(key => !existing.has(key));
  assert(
    JSON.stringify(missing) === JSON.stringify(APPROVED_MISSING_KEYS),
    "UNEXPECTED_MISSING_SET:" + JSON.stringify(missing),
  );
  return missing;
}

async function readKeys(db: D1Database): Promise<string[]> {
  const res = await db.prepare(
    "SELECT permission_key FROM access_permissions ORDER BY permission_key",
  ).all<{ permission_key: string }>();
  return res.results.map(row => row.permission_key);
}

async function count(db: D1Database, table: string): Promise<number> {
  const names: Record<string, string> = {
    grants: "access_role_permissions",
    assignments: "access_role_assignments",
    revisions: "access_permission_registry_revisions",
    registryAudit: "audit_events WHERE action = 'ACCESS_PERMISSION_REGISTRY_CHANGED'",
  };
  assert(table in names, "UNLISTED_COUNT");
  const row = await db.prepare(
    "SELECT COUNT(*) AS total FROM " + names[table],
  ).first<{ total: number }>();
  assert(row && Number.isSafeInteger(row.total), "COUNT_READBACK_FAILED:" + table);
  return row.total;
}

export async function run(): Promise<void> {
  assert(process.env.PAP1466_STAGING_PERMISSION_ADMISSION === ADMISSION, "ADMISSION_REQUIRED");
  assert(process.env.PINO_TARGET_ENV === "staging", "STAGING_ONLY");
  assert(process.env.CORE_SHA && /^[0-9a-f]{40}$/.test(process.env.CORE_SHA), "EXACT_SHA_REQUIRED");
  const checkedOut = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert(checkedOut === process.env.CORE_SHA, "CHECKOUT_SHA_MISMATCH");
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  assert(token, "STAGING_D1_WRITE_TOKEN_REQUIRED");

  const db = createD1RestDatabase({
    accountId: ACCOUNT_ID,
    databaseId: STAGING_DATABASE_ID,
    token,
  });
  const source = PERMISSION_REGISTRY.map(row => row.key);
  const before = await readKeys(db);
  const missing = validateExactStagingDelta(source, before);

  const [grantsBefore, assignmentsBefore, auditsBefore, revisionsBefore] = await Promise.all([
    count(db, "grants"), count(db, "assignments"),
    count(db, "registryAudit"), count(db, "revisions"),
  ]);

  // Only the code-owned append-only permission-identity release writer may mutate D1.
  // It also appends a registry revision and audit event in its atomic batch.
  const context = createRequestContext("staging");
  await ensurePermissionRegistry(db, context);

  const after = await readKeys(db);
  const [grantsAfter, assignmentsAfter, auditsAfter, revisionsAfter] = await Promise.all([
    count(db, "grants"), count(db, "assignments"),
    count(db, "registryAudit"), count(db, "revisions"),
  ]);
  const added = after.filter(key => !before.includes(key)).sort();
  assert(JSON.stringify(added) === JSON.stringify(missing), "ADDED_KEY_READBACK_MISMATCH");
  assert(after.length === before.length + APPROVED_MISSING_KEYS.length, "REGISTRY_COUNT_MISMATCH");
  assert(grantsAfter === grantsBefore, "ROLE_GRANTS_CHANGED");
  assert(assignmentsAfter === assignmentsBefore, "ASSIGNMENTS_CHANGED");
  assert(auditsAfter === auditsBefore + 1, "REGISTRY_AUDIT_COUNT_MISMATCH");
  assert(revisionsAfter >= revisionsBefore, "REVISION_ROWS_REGRESSED");

  const ownAudit = await db.prepare(
    "SELECT id FROM audit_events WHERE action = 'ACCESS_PERMISSION_REGISTRY_CHANGED' AND request_id = ?",
  ).bind(context.requestId).first<{ id: string }>();
  assert(ownAudit?.id, "OWN_REGISTRY_AUDIT_NOT_FOUND");

  console.log(JSON.stringify({
    outcome: "PASS",
    operation: "CODE_OWNED_STAGING_PERMISSION_IDENTITIES_ONLY",
    jiraTask: "PAP-1466",
    sourceSha: process.env.CORE_SHA,
    accountName: "PINO Core Staging",
    databaseName: "pino-core-staging",
    beforeCount: before.length,
    afterCount: after.length,
    addedKeys: added,
    roleGrantsUnchanged: grantsAfter === grantsBefore,
    roleAssignmentsUnchanged: assignmentsAfter === assignmentsBefore,
    revisionCountBefore: revisionsBefore,
    revisionCountAfter: revisionsAfter,
    auditEventId: ownAudit.id,
    requestId: context.requestId,
    productionMutation: false,
    roleGrantsPerformed: false,
  }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(error => {
    console.error(JSON.stringify({
      task: "PAP-1466",
      outcome: "FAIL_SAFE_OR_READBACK_UNVERIFIED",
      reason: error instanceof Error ? error.message.slice(0, 600) : "UNKNOWN_ERROR",
      instruction: "Inspect Staging D1 current state before any retry; never assume rollback.",
    }));
    process.exitCode = 1;
  });
}
