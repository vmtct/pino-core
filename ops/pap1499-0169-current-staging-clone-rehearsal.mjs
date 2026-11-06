// PAP-1499 / PAP-1097 PNR-WARD: isolated 0169 clone verifier for post-0168 SQL exports.
// Reads a supplied private export; no network or live D1 mutation.
// Source provenance (Staging database ID, export bookmark, freshness) must be
// independently attested before this receipt can admit a Staging migration.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const PREDECESSOR="0168_workforce_staff_center_registration.sql";
const MIGRATION="0169_pinoria_self_active_set_overlay.sql";
const SQL_SHA="434810f549e6993a9adcabd18e2f4f6dca638d930f0f860ee866527e24a6d025";
const digest=x=>createHash("sha256").update(x).digest("hex");
const quote=s=>'"'+s.replaceAll('"','""')+'"';
function integrity(db){
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys,1,"FK enforcement disabled");
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok","SQLite integrity check failed");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[],"Foreign key violation");
}
function rowDigest(db,name){
  const values=db.prepare("SELECT * FROM "+quote(name)).all().map(row=>digest(JSON.stringify(
    Object.values(row).map(v=>v instanceof Uint8Array?{blob:Buffer.from(v).toString("hex")}:typeof v==="bigint"?{bigint:v.toString()}:v)
  ))).sort();
  return {count:values.length,sha256:digest(values.join("|"))};
}
function schema(db){
  return new Map(db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")
    .all().map(row=>[row.type+":"+row.name,row.sql]));
}
export function verify0169OnIsolatedDatabase(db,migrationBytes){
  assert.equal(digest(migrationBytes),SQL_SHA,"0169 exact SQL bytes drift");
  integrity(db);
  const ledger=db.prepare("SELECT name FROM d1_migrations ORDER BY id").all().map(r=>r.name);
  assert.equal(ledger.at(-1),PREDECESSOR,"Source is not post-0168 Staging schema");
  assert.ok(!ledger.includes(MIGRATION),"Source already contains migration 0169");
  const before=schema(db);
  const oldTables=[...before.keys()].filter(k=>k.startsWith("table:")).map(k=>k.slice(6));
  assert.ok(oldTables.length>=288,"Expected populated post-0168 schema");
  assert.ok(before.has("table:workforce_staff_center_registration_links"),"0168 data model absent");
  const oldRows=new Map(oldTables.map(name=>[name,rowDigest(db,name)]));
  const oldTotal=[...oldRows.values()].reduce((sum,r)=>sum+r.count,0);
  assert.ok(oldTotal>1000,"Clone lacks populated Staging-scale data");
  db.exec("BEGIN IMMEDIATE");
  try{db.exec(migrationBytes.toString("utf8"));db.exec("COMMIT")}
  catch(e){if(db.isTransaction)db.exec("ROLLBACK");throw e}
  integrity(db);
  const after=schema(db);
  for(const [key,ddl] of before)assert.equal(after.get(key),ddl,"Old schema object drift: "+key);
  for(const name of oldTables)assert.deepEqual(rowDigest(db,name),oldRows.get(name),"Old-row digest drift: "+name);
  const added=[...after.keys()].filter(key=>!before.has(key));
  const newTables=added.filter(key=>key.startsWith("table:")).map(key=>key.slice(6)).sort();
  assert.deepEqual(newTables,[
    "pinoria_self_active_sets","pinoria_self_set_command_receipts",
    "pinoria_self_set_events","pinoria_self_starter_claims"
  ].sort(),"0169 tables are not canonical");
  for(const name of newTables)assert.equal(rowDigest(db,name).count,0,"0169 unexpectedly seeded "+name);
  for(const name of ["pinoria_self_eligible_set_snapshots","pinoria_starter_set_catalog_snapshots"])
    assert.ok(after.has("view:"+name),"0169 eligibility view missing: "+name);
  assert.equal(added.length,21,"Unexpected new schema object count");
  return {result:"PASS",kind:"POST_0168_POPULATED_ISOLATED_0169_REHEARSAL",
    sourceProvenance:"REQUIRES_INDEPENDENT_STAGING_EXPORT_ATTESTATION",
    sourceLedgerHead:ledger.at(-1),migrationSha256:digest(migrationBytes),
    priorTablesPreserved:oldTables.length,priorRowsPreserved:oldTotal,
    priorSchemaObjectsPreserved:before.size,newObjects:added.length,
    newTablesEmpty:newTables.length,integrity:"ok",fkViolations:0,liveD1Mutation:false};
}
export function verify0169ExportBytes(sourceBytes,migrationBytes){
  const db=new DatabaseSync(":memory:");
  try{
    db.exec("PRAGMA foreign_keys=OFF");
    db.exec(sourceBytes.toString("utf8"));
    db.exec("PRAGMA foreign_keys=ON");
    return {...verify0169OnIsolatedDatabase(db,migrationBytes),sourceExportSha256:digest(sourceBytes)};
  }finally{db.close()}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  assert.equal(process.argv.length,3,"Usage: node ops/pap1499-0169-current-staging-clone-rehearsal.mjs <private-export.sql>");
  const source=realpathSync(resolve(process.argv[2]));
  assert.ok(source.toLowerCase().split(sep).includes("pino-private"),"Private export directory required");
  assert.ok(source.toLowerCase().endsWith(".sql"),"SQL export required");
  const sql=readFileSync(fileURLToPath(new URL("../migrations/"+MIGRATION,import.meta.url)));
  console.log(JSON.stringify(verify0169ExportBytes(readFileSync(source),sql),null,2));
}
