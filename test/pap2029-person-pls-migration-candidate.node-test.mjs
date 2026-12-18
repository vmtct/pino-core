// Full protected predecessor chain, isolated in-memory SQLite, no live environment.
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readdirSync,readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {migrationCandidate} from "../ops/pap2029-person-pls-migration-candidate.mjs";
const migrationDir=new URL("../migrations/",import.meta.url);
const names=readdirSync(migrationDir).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort();
function predecessor(){
 const tip="0229_workforce_custom_effective_hours.sql";
 assert.equal(names.at(-1),tip,"Requalify the candidate against the new migration tip before allocation");
 const bytes=readFileSync(new URL(tip,migrationDir));
 assert.equal(createHash("sha256").update(bytes).digest("hex"),"b9c46743022fce2e4c57d072c66c96168d3657c1f8888ce11c4abcd85cf15ff4");
 const db=new DatabaseSync(":memory:");
 try{for(const name of names)db.exec(readFileSync(new URL(name,migrationDir),"utf8"));return db;}
 catch(error){db.close();throw error;}
}
function install(db,sql=migrationCandidate().sql){
 db.exec("BEGIN IMMEDIATE");
 try{db.exec(sql);db.exec("COMMIT");}
 catch(error){db.exec("ROLLBACK");throw error;}
}
const mode=db=>({...db.prepare("SELECT mode,epoch FROM candidate_person_pls_cutover_control WHERE id=1").get()});
const drain=db=>db.exec("UPDATE candidate_person_pls_cutover_control SET mode='DRAIN',epoch=2 WHERE id=1 AND mode='LEGACY' AND epoch=1");
const activate=db=>db.exec("UPDATE candidate_person_pls_cutover_control SET mode='PERSON',epoch=3 WHERE id=1 AND mode='DRAIN' AND epoch=2");
test("assembled schema preserves reviewed components, exact deterministic SHA and production-neutral default",()=>{
 const bundle=migrationCandidate();
 assert.equal(bundle.manifest.length,13);
 assert.equal(bundle.sha256,createHash("sha256").update(bundle.sql).digest("hex"));
 assert.deepEqual(migrationCandidate(),bundle);
 for(const {name,sha256} of bundle.manifest)assert.equal(sha256,createHash("sha256").update(readFileSync(new URL("../ops/"+name,import.meta.url))).digest("hex"));
 const db=predecessor();
 try{
  install(db);
  assert.deepEqual(mode(db),{mode:"LEGACY",epoch:1});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM candidate_legacy_pls_source_projection").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events").get().n,0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  drain(db);activate(db);
  assert.deepEqual(mode(db),{mode:"PERSON",epoch:3});
 }finally{db.close();}
});
test("populated legacy history survives additive migration; empty activation cannot overwrite it",()=>{
 const db=predecessor();
 try{
  const at="2026-11-30T00:00:00.000Z",id="00000000-0000-7000-8000-000000000901",subject="00000000-0000-7000-8000-000000000902";
  db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,'pinoria.pls.toppi_practice.v1',?,?,?,'{}',?)").run(id,"a".repeat(64),"b".repeat(64),subject,at);
  const before={...db.prepare("SELECT * FROM command_receipts WHERE id=?").get(id)};
  install(db);
  assert.deepEqual(mode(db),{mode:"LEGACY",epoch:1});
  assert.deepEqual({...db.prepare("SELECT * FROM command_receipts WHERE id=?").get(id)},before);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM candidate_person_pls_events").get().n,0);
  db.exec("BEGIN IMMEDIATE");
  try{drain(db);assert.throws(()=>activate(db),/PLS_EMPTY_ACTIVATION_REQUIRED/);}
  finally{db.exec("ROLLBACK");}
  assert.deepEqual(mode(db),{mode:"LEGACY",epoch:1});
  assert.deepEqual({...db.prepare("SELECT * FROM command_receipts WHERE id=?").get(id)},before);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});

test("a late migration error rolls back every component and leaves the predecessor usable",()=>{
 const db=predecessor();
 try{
  const schema=()=>db.prepare("SELECT type,name,sql FROM sqlite_schema ORDER BY type,name").all();
  const before=schema();
  assert.throws(()=>install(db,migrationCandidate().sql+"\nSELECT * FROM pap2470_missing_guard;"),/no such table: pap2470_missing_guard/);
  assert.deepEqual(schema(),before);
  install(db);
  assert.deepEqual(mode(db),{mode:"LEGACY",epoch:1});
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
