// PAP-1235 / PAP-1396 — read-only real Staging 0164 -> 0165 clone rehearsal.
// Usage: node ops/pap1235-staging-0165-clone-rehearsal.mjs PRIVATE_EXPORT.sql migrations/0165_workforce_global_shift_templates.sql
// Export must remain under D:\\pino-private. No remote writes, no PII output.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {resolve, basename, sep} from "node:path";
import {DatabaseSync} from "node:sqlite";

assert.equal(process.argv.length, 4, "private export and migration path are required");
const source = resolve(process.argv[2]);
const migration = resolve(process.argv[3]);
assert.ok(source.toLowerCase().split(sep).includes("pino-private"), "not a private export");
assert.equal(basename(migration), "0165_workforce_global_shift_templates.sql");
assert.notEqual(source, migration);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const sourceBytes = readFileSync(source);
const sql = readFileSync(migration);
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys=OFF");
db.exec(sourceBytes.toString("utf8"));
db.exec("PRAGMA foreign_keys=ON");
assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
const ledger = db.prepare("SELECT name FROM d1_migrations ORDER BY id").all().map(row => row.name);
assert.equal(ledger.at(-1), "0164_pinoria_self_item_loadout.sql");
const fkBefore = db.prepare("PRAGMA foreign_key_check").all();
assert.equal(fkBefore.length, 0, "pre-existing FK violations");
const objects = () => new Map(
  db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all()
    .map(({type,name,sql}) => [type + ":" + name, sql])
);
const quote = text => '"' + text.replaceAll('"', '""') + '"';
function digest(table, columns) {
  const select = columns ? columns.map(quote).join(", ") : "*";
  const values = db.prepare(`SELECT ${select} FROM ${quote(table)}`).all();
  const rowHashes = values.map(row => {
    const data = Object.values(row).map(v => v instanceof Uint8Array ? {blob: Buffer.from(v).toString("hex")} : v);
    return sha(Buffer.from(JSON.stringify(data)));
  }).sort();
  return {count:values.length,hash:sha(Buffer.from(rowHashes.join("|")))};
}
const beforeObjects = objects();
const tables = [...beforeObjects.keys()].filter(k => k.startsWith("table:")).map(k => k.slice(6));
assert.ok(tables.includes("workforce_shift_templates"));
const oldColumns = db.prepare("PRAGMA table_info(workforce_shift_templates)").all().map(r => r.name);
assert.ok(!oldColumns.includes("scope_type"), "0165 already applied");
const beforeRows = new Map(tables.map(t => [t,digest(t)]));
const beforeTemplates = digest("workforce_shift_templates", oldColumns);
try {
  db.exec("BEGIN IMMEDIATE;\n" + sql.toString("utf8") + "\nCOMMIT;");
} catch(err) {
  if(db.isTransaction) db.exec("ROLLBACK");
  throw err;
}
assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1, "FK enforcement disabled");
assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0, "FK violations after migration");
const afterObjects=objects();
const afterTables=[...afterObjects.keys()].filter(k=>k.startsWith("table:")).map(k=>k.slice(6)).sort();
assert.deepEqual(afterTables,[...tables].sort(),"new or missing persistent tables");
for (const table of tables) {
  if(table==="workforce_shift_templates"){
    assert.deepEqual(digest(table,oldColumns),beforeTemplates,"existing template facts changed");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM workforce_shift_templates WHERE scope_type<>'CENTER' OR center_id IS NULL").get().n,0,"historic scope changed");
  } else {
    assert.deepEqual(digest(table),beforeRows.get(table),`historical data changed in ${table}`);
  }
}
function owned(key){
  const name=key.slice(key.indexOf(":")+1);
  return name==="workforce_shift_templates"||
    name.startsWith("workforce_shift_template_")||
    name.startsWith("idx_workforce_shift_templates_")||
    name==="workforce_shift_assignment_context_insert"||
    name==="workforce_availability_item_context_insert";
}
for(const [key,ddl] of beforeObjects){
  if(!owned(key)) assert.equal(afterObjects.get(key),ddl,`unrelated schema object changed: ${key}`);
}
assert.ok(![...afterObjects.keys()].some(k=>k.includes("pap1235_")),"temporary artifacts remain");
for(const name of ["workforce_shift_template_code_insert","workforce_shift_template_code_update","workforce_shift_assignment_context_insert","workforce_availability_item_context_insert"]){
  assert.ok(afterObjects.has("trigger:"+name),`missing guard: ${name}`);
}
const at="2026-11-03T00:00:00.000Z";
const code="PAP1396_REHEARSAL_GLOBAL_0165";
db.prepare("INSERT INTO workforce_shift_templates (id,scope_type,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES (?,'GLOBAL',NULL,?,'PAP1396 fixture','08:00','09:00','INACTIVE',?,?)")
  .run("019a4000-0000-7000-8000-000000000165",code,at,at);
const center=db.prepare("SELECT id FROM centers LIMIT 1").get();
let collision="NOT_RUN_NO_CENTER";
if(center){
  assert.throws(()=>db.prepare("INSERT INTO workforce_shift_templates (id,scope_type,center_id,code,display_label,start_local_time,end_local_time,status,created_at,updated_at) VALUES (?,'CENTER',?,?,'PAP1396 fixture','08:00','09:00','ACTIVE',?,?)")
    .run("019a4000-0000-7000-8000-000000000166",center.id,code,at,at),/CODE_CONFLICT/);
  collision="PASS";
}
console.log(JSON.stringify({
  result:"PASS",kind:"PAP1235_REAL_STAGING_0164_TO_0165_CLONE",
  sourceLedgerHead:ledger.at(-1),sourceExportSha256:sha(sourceBytes),
  migrationSha256:sha(sql),historicalTablesPreserved:tables.length,
  historicalSchemaObjectsBefore:beforeObjects.size,
  historicalRowsPreserved:[...beforeRows.values()].reduce((n,r)=>n+r.count,0),
  existingTemplatesPreserved:beforeTemplates.count,foreignKeyViolationsBefore:fkBefore.length,
  foreignKeyViolationsAfter:0,crossScopeCollisionProbe:collision
},null,2));
