import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "ops/pap1548-guardian-consumer-inventory.json"), "utf8"));
function sourceFiles(directory = "src") {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const name = directory + "/" + entry.name;
    if (entry.isDirectory()) return sourceFiles(name);
    return entry.isFile() && /\.(?:ts|tsx|js|mjs)$/.test(entry.name) ? [name] : [];
  });
}
const files = () => sourceFiles().filter(file =>
  readFileSync(join(root, file), "utf8").includes("guardian_relationships"),
).sort();

test("PAP-1548 SCH-PARENTS-GUARDIANS — direct reader/writer cutover inventory is exhaustive", () => {
  assert.equal(manifest.task, "PAP-1548");
  assert.match(manifest.migration, /MIG-TBD.*unallocated/i, "Guardian migration remains unbooked");
  assert.match(manifest.epic, /SCH-PARENTS-GUARDIANS/);
  assert.equal(manifest.consumers.length, 16, "G0 baseline is exactly 16 direct runtime consumers");
  const documented = manifest.consumers.map(row => row.path).sort();
  assert.equal(new Set(documented).size, documented.length, "duplicate inventory entries");
  // Contacts PAP-1549 is an unmerged sibling PR. Exactly this one declared
  // future reader may appear when the two guarded PRs are integrated.
  const planned = manifest.plannedConsumers ?? [];
  const futurePath = "src/modules/identity/application/parent-contact-atomic-center-guard.ts";
  assert.deepEqual(planned.map(row => row.path), [futurePath], "Only the reviewed PAP-1549 consumer may be pending");
  const plannedPaths = new Set(planned.map(row => row.path));
  for (const row of planned) {
    assert.equal(row.owner, "PAP-1549 / Core Draft PR #2018");
    assert.equal(row.status, "PENDING_MERGE");
    assert.equal(row.kind, "read");
    assert.ok(row.cutoverRequirement.length >= 50, "Pending consumer lacks migration obligation");
    if (existsSync(join(root,row.path))) {
      assert.match(readFileSync(join(root,row.path), "utf8"), /guardian_relationships/,
        "Pending consumer is present but no longer accesses Guardian schema");
    }
  }
  assert.deepEqual(
    files().filter(file => !plannedPaths.has(file)), documented,
    "Unreviewed guardian_relationships consumer change; reconcile PAP-1548 inventory",
  );
  for (const row of manifest.consumers) {
    assert.match(row.path, /^src\/modules\/[a-z-]+\/application\/[a-z0-9-]+\.ts$/);
    assert.ok(["read", "read-write"].includes(row.kind), row.path + " unclassified kind");
    assert.ok(row.cutoverRequirement.length >= 20, row.path + " missing current-only acceptance");
    assert.match(readFileSync(join(root, row.path), "utf8"), /guardian_relationships/);
  }
});

test("PAP-1548 — every writer and authorization-sensitive consumer is explicitly owned", () => {
  const writers = manifest.consumers.filter(row => row.kind === "read-write").map(row => row.path).sort();
  assert.deepEqual(writers, [
    "src/modules/identity/application/guardian-relationship-service.ts",
    "src/modules/identity/application/student-intake-service.ts",
    "src/modules/legacy-import/application/pap21-legacy-import-service.ts",
    "src/modules/participation/application/first-attendance-promotion-service.ts",
  ]);
  const byPath = new Map(manifest.consumers.map(row => [row.path, row.cutoverRequirement]));
  for (const securityConsumer of [
    "src/modules/billing/application/billing-service.ts",
    "src/modules/identity/application/parent-student-access-service.ts",
    "src/modules/identity/application/piner-handoff-service.ts",
    "src/modules/membership/application/specialty-foundation-service.ts",
  ]) {
    assert.ok(byPath.has(securityConsumer), "Authorization path missing: " + securityConsumer);
  }
});


test("PAP-1548 — historic Guardian SQL migration and trigger changes remain classified before MIG-TBD cutover", () => {
  const history = manifest.guardianSqlHistory;
  assert.equal(history.length, 10, "10-file baseline Guardian SQL history remains explicit");
  assert.equal(new Set(history.map(row => row.path)).size, history.length, "duplicate SQL migration entry");
  const expectedFiles = readdirSync(join(root, "migrations"))
    .filter(name => name.endsWith(".sql"))
    .filter(name => /\bguardian_relationships\b/i.test(readFileSync(join(root, "migrations", name), "utf8")))
    .map(name => "migrations/" + name).sort();
  assert.deepEqual(history.map(row => row.path).sort(), expectedFiles,
    "Unclassified Guardian SQL migration: reconcile actual Guardian change without blocking unrelated migrations");

  for (const entry of history) {
    assert.match(entry.path, /^migrations\/\d{4}_[a-z0-9_]+\.sql$/);
    assert.ok(entry.reason.length >= 30, "Migration must explain the future current-only cutover risk: " + entry.path);
    assert.equal(new Set(entry.guardianTriggerNames).size, entry.guardianTriggerNames.length);
    const sql = readFileSync(join(root, entry.path), "utf8");
    const sourceTriggers = [...sql.matchAll(/CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_]+)\b([\s\S]*?)\bEND\s*;/gi)]
      .filter(match => /\bguardian_relationships\b/i.test(match[0]))
      .map(match => match[1]).sort();
    assert.deepEqual([...entry.guardianTriggerNames].sort(), sourceTriggers,
      "Unclassified Guardian-referencing CREATE TRIGGER in " + entry.path);
  }

  const names = new Set(history.flatMap(row => row.guardianTriggerNames));
  for (const required of [
    "identity_promotions_guardian_match",
    "guardian_relationship_overlap_insert", "guardian_relationship_overlap_update",
    "guardian_primary_overlap_insert", "guardian_primary_overlap_update",
    "guardian_relationship_delete_guard", "toppi_enrollment_eligibility_insert",
    "bill_item_sale_authority_guard", "os_walkin_linked_student_guard",
    "bill_draft_issue_guard", "bill_draft_item_insert_guard",
  ]) assert.ok(names.has(required), "Critical legacy Guardian trigger missing: " + required);
  assert.match(manifest.guardianSqlHistoryNote, /not a snapshot of SQLite's active triggers/,
    "Do not confuse source DDL inventory with actual local D1 trigger evidence");
});


test("PAP-1548 — ordered SQL chain preserves the pre-cutover Guardian trigger contract", () => {
  // MIG-TBD: migration numbering is just-in-time. Other Epics may append SQL after 0170.
  // Re-attest these schema/trigger assertions on the actual Guardian current-only cutover.
  // No Staging or Production D1 used: all ordered migrations run in-memory.
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON");
    const migrationFiles = readdirSync(join(root, "migrations"))
      .filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
    assert.equal(migrationFiles[167], "0170_specialty_unlock_v2_catalog.sql",
      "Immutable baseline through 0170 changed; re-attest the Guardian baseline");
    assert.ok(migrationFiles.length >= 168,
      "Expected at least the 168 pre-cutover migrations; unrelated later migrations are allowed");
    for (const name of migrationFiles) {
      db.exec(readFileSync(join(root, "migrations", name), "utf8"));
    }
    const active = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND sql LIKE '%guardian_relationships%' ORDER BY name",
    ).all().map(row => row.name);
    assert.deepEqual(active, [
      "bill_draft_issue_guard",
      "bill_draft_item_insert_guard",
      "bill_item_sale_authority_guard",
      "guardian_primary_overlap_insert",
      "guardian_primary_overlap_update",
      "guardian_relationship_delete_guard",
      "guardian_relationship_overlap_insert",
      "guardian_relationship_overlap_update",
      "os_walkin_linked_student_guard",
      "toppi_enrollment_eligibility_insert",
    ], "Active pre-cutover Guardian triggers changed: reconcile all cutover consumers");
    const columns = db.prepare("PRAGMA table_info(guardian_relationships)").all().map(row => row.name);
    for (const temporal of ["status", "effective_from", "effective_until_exclusive", "is_primary_guardian"]) {
      assert.ok(columns.includes(temporal), "Pre-cutover Guardian column changed: " + temporal);
    }
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});
