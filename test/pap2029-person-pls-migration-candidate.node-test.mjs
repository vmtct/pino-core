// Full protected predecessor chain, isolated in-memory SQLite, no live environment.
import process from "node:process";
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
 assert.ok(names.includes(tip),"Missing reviewed predecessor");
 if(process.env.PAP2470_QUALIFY_TIP==="1") assert.equal(names.at(-1),tip,"Requalify the candidate against the new migration tip before allocation");
 const bytes=readFileSync(new URL(tip,migrationDir));
 assert.equal(createHash("sha256").update(bytes).digest("hex"),"b9c46743022fce2e4c57d072c66c96168d3657c1f8888ce11c4abcd85cf15ff4");
 const db=new DatabaseSync(":memory:");
 try{for(const name of names.slice(0,names.indexOf(tip)+1))db.exec(readFileSync(new URL(name,migrationDir),"utf8"));return db;}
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

test("Toppi receipts respect both cutover boundaries while unrelated commands stay writable",()=>{
 const db=predecessor();
 try{
  install(db);
  const legacy="pinoria.pls.toppi_practice.v1",person="pinoria.pls.toppi_person.v1";
  const write=db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,'{}',?)");
  const receipt=(scope,n)=>write.run("00000000-0000-7000-8000-00000000090"+n,scope,String(n).repeat(64),"b".repeat(64),"00000000-0000-7000-8000-000000000910","2026-12-18T00:00:00.000Z");
  db.exec("SAVEPOINT rehearsal");
  assert.equal(receipt(legacy,1).changes,1);
  assert.throws(()=>receipt(person,2),/PLS_PERSON_WRITE_FENCED/);
  db.exec("ROLLBACK TO rehearsal; RELEASE rehearsal");
  drain(db);
  assert.throws(()=>receipt(legacy,3),/PLS_LEGACY_WRITE_FENCED/);
  assert.throws(()=>receipt(person,4),/PLS_PERSON_WRITE_FENCED/);
  assert.equal(receipt("qa.unrelated.v1",5).changes,1);
  activate(db);
  assert.throws(()=>receipt(legacy,6),/PLS_LEGACY_WRITE_FENCED/);
  assert.equal(receipt(person,7).changes,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM command_receipts").get().n,2);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close();}
});
