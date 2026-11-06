// PAP-1499 / Epic PAP-1097 PNR-WARD — 0169 historical populated D1 clone check.
// Read-only source export. Writes ONLY an in-memory SQLite clone; never Staging.
// The known 0167 export predates Staging's 0168 apply: this is NOT a
// current-Staging export rehearsal nor Staging migration authorization.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const EXPECTED_SOURCE = "57e1a338b0198464ea35811d87191ed5f271142e8123dfdaf2773f8f008ddd07";
const EXPECTED_0168 = "0e2f91f6664f94c9a6aee045776affd908bab376582539bd2793483b264478b3";
const EXPECTED_0169 = "434810f549e6993a9adcabd18e2f4f6dca638d930f0f860ee866527e24a6d025";
const migration = name => readFileSync(fileURLToPath(new URL("../migrations/" + name, import.meta.url)));
const quote = name => '"' + name.replaceAll('"','""') + '"';
const objects = db => new Map(db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")
  .all().map(r=>[r.type + ":" + r.name, r.sql]));
function digestTable(db,name) {
  const hashes=db.prepare("SELECT * FROM "+quote(name)).all().map(row=>sha(JSON.stringify(
    Object.values(row).map(v=>v instanceof Uint8Array?{blob:Buffer.from(v).toString("hex")}:typeof v==="bigint"?{bigint:v.toString()}:v)
  ))).sort();
  return {count:hashes.length,sha256:sha(hashes.join("|"))};
}
function snapshot(db) {
  const schema=objects(db);
  const tables=[...schema.keys()].filter(k=>k.startsWith("table:")).map(k=>k.slice(6));
  const rows=new Map(tables.map(name=>[name,digestTable(db,name)]));
  return {schema,tables,rows,totalRows:[...rows.values()].reduce((n,r)=>n+r.count,0)};
}
function integrity(db) {
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok","SQLite integrity failure");
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0,"Foreign key violation");
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys,1,"Foreign keys disabled");
}
function unchanged(db,before) {
  const after=objects(db);
  for (const [key,ddl] of before.schema) assert.equal(after.get(key),ddl,"Historical schema changed: "+key);
  for (const name of before.tables) assert.deepEqual(digestTable(db,name),before.rows.get(name),"Historical rows changed: "+name);
  return after;
}
function apply(db,sql) {
  db.exec("BEGIN IMMEDIATE");
  try { db.exec(sql.toString("utf8"));db.exec("COMMIT"); }
  catch(e){if(db.isTransaction)db.exec("ROLLBACK");throw e;}
}
export function rehearse(source,sql168,sql169) {
  assert.equal(sha(source),EXPECTED_SOURCE,"Historical Staging export SHA mismatch");
  assert.equal(sha(sql168),EXPECTED_0168,"Exact 0168 SQL drift");
  assert.equal(sha(sql169),EXPECTED_0169,"Exact 0169 SQL drift");
  const db=new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=OFF");
    db.exec(source.toString("utf8"));
    db.exec("PRAGMA foreign_keys=ON");
    const ledger=db.prepare("SELECT name FROM d1_migrations ORDER BY id").all().map(r=>r.name);
    assert.equal(ledger.at(-1),"0167_bill_draft_issue_price_authority.sql","Export must end at 0167");
    assert.ok(!ledger.some(s=>/0168_|0169_/.test(s)),"Export already applied 0168/0169");
    integrity(db);
    const before168=snapshot(db);
    assert.ok(before168.tables.length>250 && before168.totalRows>1000,"Export not populated at staging scale");
    apply(db,sql168);
    integrity(db);
    const after168=unchanged(db,before168);
    assert.ok(after168.has("table:workforce_staff_center_registration_links"),"0168 prerequisite absent");
    const before169=snapshot(db);
    assert.ok(before169.tables.length>before168.tables.length,"0168 did not add new tables");
    apply(db,sql169);
    integrity(db);
    const after169=unchanged(db,before169);
    const added=[...after169.keys()].filter(k=>!before169.schema.has(k));
    const newTables=added.filter(k=>k.startsWith("table:")).map(k=>k.slice(6));
    const expectedTables=["pinoria_self_set_command_receipts","pinoria_self_active_sets",
      "pinoria_self_set_events","pinoria_self_starter_claims"];
    assert.deepEqual(newTables.sort(),expectedTables.sort(),"New 0169 table set incorrect");
    for(const name of newTables)assert.equal(digestTable(db,name).count,0,"Migration seeded data in "+name);
    for(const view of ["pinoria_self_eligible_set_snapshots","pinoria_starter_set_catalog_snapshots"])
      assert.ok(after169.has("view:"+view),"Missing 0169 eligibility view "+view);
    assert.ok(added.filter(k=>k.startsWith("trigger:")).length>=8,"Required 0169 guards missing");
    return {result:"PASS",kind:"HISTORICAL_0167_EXPORT_THEN_LOCAL_0168_AND_0169",
      currentStagingCloneGate:"NOT_VERIFIED", liveD1Mutation:false,
      sourceSha256:sha(source),sourceLedgerHead:ledger.at(-1),
      sha256_0168:sha(sql168),sha256_0169:sha(sql169),
      baselineTables:before168.tables.length,baselineRows:before168.totalRows,
      preservedThrough0168:before168.tables.length,preservedThrough0169:before169.tables.length,
      populatedRowsPreservedThrough0169:before169.totalRows,
      added0169Objects:added.length,added0169Tables:newTables.length,
      fkViolations:0,integrity:"ok"};
  }finally{db.close();}
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  assert.equal(process.argv.length,3,"Usage: node ops/pap1499-0169-populated-clone-rehearsal.mjs C:\\pino-private\\<staging-export>.sql");
  const source=realpathSync(resolve(process.argv[2]));
  assert.ok(source.toLowerCase().split(sep).includes("pino-private"),"Export must remain private");
  const bytes=readFileSync(source);
  console.log(JSON.stringify(rehearse(bytes,migration("0168_workforce_staff_center_registration.sql"),
    migration("0169_pinoria_self_active_set_overlay.sql")),null,2));
}
