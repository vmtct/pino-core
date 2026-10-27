import { test } from "node:test";
import { strict as assert } from "node:assert";
import { verifyStagingMigrationLedger as verify } from "./staging-cd-guard.mjs";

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
