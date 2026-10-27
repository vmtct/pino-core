import { test } from "node:test";
import { strict as assert } from "node:assert";
import { verifyStagingMigrationLedger as verify, PAP1061_0143_SHA256 } from "./staging-cd-guard.mjs";
import { readFileSync } from "node:fs";

const files={
  "0001_initial.sql":"CREATE TABLE t(id TEXT PRIMARY KEY);",
  "0002_guard.sql":"DROP TRIGGER IF EXISTS pinoria_character_loadout_update_learner_guard;",
  "0003_affiliation.sql":"CREATE TABLE affiliates(id TEXT PRIMARY KEY); CREATE INDEX idx_affiliates ON affiliates(id);"
};
const run=(sources,applied,mode="before")=>verify({mode,appliedNames:applied,migrationSources:sources});

test("Staging CD allows safe additive changes after matching ledger prefix",()=>{
  const v=run(files,["0001_initial.sql"]);
  assert.deepEqual(v.pending,["0002_guard.sql","0003_affiliation.sql"]);
  assert.equal(v.result,"PASS");
});
test("Staging CD fails closed on renamed/unrecognized ledger entries",()=>{
  assert.throws(()=>run(files,["0001_initial.sql","0009_unknown.sql"]),/non-prefix ledger divergence/);
});
test("Staging CD disallows DELETE without separate admission",()=>{
  assert.throws(()=>run({...files,"0004_delete.sql":"DELETE FROM student_profiles;"},Object.keys(files)),/requires explicit migration admission/);
});
test("Staging CD disallows DROP TABLE",()=>{
  assert.throws(()=>run({...files,"0004_drop.sql":"DROP TABLE student_profiles;"},Object.keys(files)),/requires explicit migration admission/);
});
test("Staging CD disallows removal of arbitrary access-control triggers",()=>{
  assert.throws(()=>run({...files,"0004_guard_bypass.sql":"DROP TRIGGER IF EXISTS access_permissions_guard;"},Object.keys(files)),/requires explicit migration admission/);
});
test("Staging CD after receipt rejects unapplied migration files",()=>{
  assert.throws(()=>run(files,["0001_initial.sql"],"after"),/not all migrations applied/);
});
test("Staging CD after receipt passes when every migration is present",()=>{
  assert.deepEqual(run(files,Object.keys(files),"after").pending,[]);
});
test("Staging CD rejects duplicate ledger rows",()=>{
  assert.throws(()=>run(files,["0001_initial.sql","0001_initial.sql"]),/duplicate D1 ledger/);
});

const pap1061File="0143_optional_staff_registration_pii.sql";
const pap1061Prior="0142_student_center_affiliations.sql";
const pap1061Actual=readFileSync(new URL("../migrations/"+pap1061File,import.meta.url),"utf8");
const pap1061Manifest={
 [pap1061Prior]:"CREATE TABLE pap1061_predecessor (id TEXT PRIMARY KEY);",
 [pap1061File]:pap1061Actual
};
const pap1061Args=(extra={})=>({
 mode:"before",appliedNames:[pap1061Prior],migrationSources:pap1061Manifest,...extra
});
test("PAP-1061 refuses nonadditive 0143 without isolated-clone rehearsal admission",()=>{
 assert.throws(()=>verify(pap1061Args()),/requires exact-hash PAP-1061 rehearsal admission/);
});
test("PAP-1061 permits ONLY pinned 0143 after explicit matching source-hash gate",()=>{
 const v=verify(pap1061Args({approvedPAP1061Sha256:PAP1061_0143_SHA256}));
 assert.deepEqual(v.pending,[pap1061File]);
 assert.equal(v.result,"PASS");
});
test("PAP-1061 rejects even admitted 0143 if content, order, or pending set drifts",()=>{
 const admitted={approvedPAP1061Sha256:PAP1061_0143_SHA256};
 assert.throws(()=>verify(pap1061Args({...admitted,migrationSources:{...pap1061Manifest,[pap1061File]:pap1061Actual+"\n-- tampered"}})),/exact-hash/);
 assert.throws(()=>verify(pap1061Args({...admitted,appliedNames:[]})),/exact-hash/);
 assert.throws(()=>verify(pap1061Args({...admitted,migrationSources:{...pap1061Manifest,"0144_another.sql":"CREATE TABLE sample(id INT)"}})),/exact-hash/);
 assert.throws(()=>verify(pap1061Args({approvedPAP1061Sha256:"f".repeat(64)})),/exact-hash/);
});
