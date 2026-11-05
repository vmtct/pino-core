// PAP-220 / PAP-1406 / PAP-1409 — MIG-0168 real populated Staging clone rehearsal.
// Usage: node ops/pap1406-staff-center-0168-staging-clone-rehearsal.mjs D:\\pino-private\\<export>.sql
// Source MUST be a private, read-only D1 Staging SQL export already acquired via
// an authorized, non-disruptive process. This script does not contact Cloudflare,
// write to D1, print private rows or alter the original export.
// Synthetic test runs never constitute the real populated clone receipt.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { realpathSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const MIGRATION_NAME = "0168_workforce_staff_center_registration.sql";
const PREDECESSOR_NAME = "0167_bill_draft_issue_price_authority.sql";
const PINNED_SQL_SHA256 = "0e2f91f6664f94c9a6aee045776affd908bab376582539bd2793483b264478b3";
const NEW_TABLE_NAMES = [
  "workforce_staff_center_registration_links",
  "workforce_staff_center_registration_link_events",
  "workforce_staff_center_registration_requests",
  "workforce_staff_center_registration_documents",
  "workforce_staff_center_registration_review_commands",
];
const hash = value => createHash("sha256").update(value).digest("hex");
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const tableName = key => key.slice("table:".length);

function databaseObjects(db) {
  return new Map(db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")
    .all().map(({type,name,sql}) => [type + ":" + name, sql]));
}

function digestTable(db, name) {
  const statement = db.prepare("SELECT * FROM " + quote(name));
  const rows = statement.all();
  const hashes = rows.map(row => {
    const values = Object.values(row).map(value => {
      if (value instanceof Uint8Array) return {blob:Buffer.from(value).toString("hex")};
      if (typeof value === "bigint") return {bigint:value.toString()};
      return value;
    });
    return hash(JSON.stringify(values));
  }).sort();
  return { count: rows.length, hash: hash(hashes.join("|")) };
}

function clean(db) {
  const integrity = db.prepare("PRAGMA integrity_check").all();
  assert.equal(integrity.length, 1, "integrity_check did not report one result");
  assert.equal(integrity[0].integrity_check, "ok", "SQLite integrity not OK");
  const foreign = db.prepare("PRAGMA foreign_key_check").all();
  assert.equal(foreign.length, 0, "foreign_key_check must be empty");
  return { integrity:"ok", fkViolations:0 };
}

/** Runs against the in-memory copy only. No server writes. */
export function rehearseStaffCenter0168(sourceSql, migrationSql) {
  assert.equal(hash(migrationSql), PINNED_SQL_SHA256, "0168 SQL exact bytes changed; re-approve pinned hash");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=OFF");
    db.exec(sourceSql.toString("utf8"));
    db.exec("PRAGMA foreign_keys=ON");
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1, "FK enforcement disabled");
    const ledger = db.prepare("SELECT name FROM d1_migrations ORDER BY id").all().map(row=>row.name);
    assert.equal(ledger.at(-1), PREDECESSOR_NAME, "snapshot must have applied through exactly 0167");
    assert.equal(ledger.includes(MIGRATION_NAME), false, "0168 already applied in export");

    const preClean = clean(db);
    const before = databaseObjects(db);
    const tables = [...before.keys()].filter(key=>key.startsWith("table:")).map(tableName);
    assert.ok(tables.includes("workforce_staff_registration_requests"), "legacy Staff request baseline absent");
    assert.ok(tables.includes("workforce_staff_members"), "canonical Staff baseline absent");
    assert.ok(tables.includes("centers"), "Center baseline absent");
    assert.ok(NEW_TABLE_NAMES.every(name=>!tables.includes(name)), "0168 schema already exists");
    // Real populated clone is required. A bare schema-only fixture is not evidence.
    assert.ok(tables.length >= 250, "snapshot lacks Staging-scale existing tables");
    const beforeRows = new Map(tables.map(name=>[name,digestTable(db,name)]));
    const oldRowCount = [...beforeRows.values()].reduce((n,v)=>n+v.count,0);
    assert.ok(oldRowCount > 1000, "snapshot is unpopulated / not valid as Staging rehearsal");
    try {
      db.exec("BEGIN IMMEDIATE;\n" + migrationSql.toString("utf8") + "\nCOMMIT;");
    } catch (e) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw e;
    }
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys,1,"FK enforcement unexpectedly disabled");
    const postClean = clean(db);
    const after = databaseObjects(db);
    for (const [key,ddl] of before) {
      assert.equal(after.get(key),ddl,"Existing D1 schema object changed: " + key);
    }
    for (const name of tables) {
      assert.deepEqual(digestTable(db,name),beforeRows.get(name),"Historical data changed in: "+name);
    }
    for (const name of NEW_TABLE_NAMES) {
      assert.ok(after.has("table:"+name),"Expected Center Registration table absent: "+name);
      assert.equal(digestTable(db,name).count,0,"Migration must not seed or backfill: "+name);
    }
    const newKeys = [...after.keys()].filter(key=>!before.has(key));
    for (const key of newKeys) {
      const name = key.slice(key.indexOf(":")+1);
      assert.ok(
        NEW_TABLE_NAMES.includes(name) || (key.startsWith("index:") && name.startsWith("idx_workforce_staff_center_")),
        "Unexpected new schema object: "+key,
      );
    }
    assert.equal(newKeys.filter(key=>key.startsWith("table:")).length,NEW_TABLE_NAMES.length,
      "Unexpected persistent tables added");
    return {
      result:"PASS", kind:"PAP1406_0167_TO_0168_LOCAL_CLONE",
      provenance:"OPERATOR_SUPPLIED_EXPORT_REQUIRES_INDEPENDENT_VERIFICATION",
      sourceLedgerHead:ledger.at(-1), migrationSha256:hash(migrationSql),
      historicalTablesPreserved:tables.length, historicalSchemaObjectsPreserved:before.size,
      historicalRowsPreserved:oldRowCount, newEmptyTables:NEW_TABLE_NAMES.length,
      foreignKeyViolationsBefore:preClean.fkViolations,
      foreignKeyViolationsAfter:postClean.fkViolations,
      integrityBefore:preClean.integrity, integrityAfter:postClean.integrity,
    };
  } finally {
    db.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length,3,"Usage: node <script> <private Staging SQL export>");
  const source = realpathSync(resolve(process.argv[2]));
  assert.ok(source.toLowerCase().split(sep).includes("pino-private"),
    "Export must remain in the dedicated private directory");
  assert.ok(source.toLowerCase().endsWith(".sql"),"Expected a private SQL export");
  const migrationBytes = readFileSync(fileURLToPath(new URL("../migrations/"+MIGRATION_NAME,import.meta.url)));
  const sourceBytes = readFileSync(source);
  const outcome = rehearseStaffCenter0168(sourceBytes,migrationBytes);
  console.log(JSON.stringify({...outcome,sourceExportSha256:hash(sourceBytes)},null,2));
}
