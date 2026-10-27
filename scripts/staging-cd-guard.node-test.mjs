import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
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

const structuralName = "0143_optional_staff_registration_pii.sql";
const structuralSql = readFileSync(new URL("../migrations/" + structuralName, import.meta.url), "utf8");
const admittedPrefix = {...files, "0142_student_center_affiliations.sql":"CREATE TABLE affiliations(id TEXT PRIMARY KEY);"};
const admittedLedger = Object.keys(admittedPrefix);

test("PAP-1061 allows only exact 0143 after canonical 0142 on staging",()=>{
  const result=run({...admittedPrefix,[structuralName]:structuralSql},admittedLedger);
  assert.deepEqual(result.pending,[structuralName]);
  assert.equal(result.result,"PASS");
});

test("PAP-1061 rejects even a one-character structural migration mutation",()=>{
  assert.throws(()=>run({...admittedPrefix,[structuralName]:structuralSql+"\n-- drift"},admittedLedger),/requires explicit migration admission/);
});

test("PAP-1061 denies 0143 if the previous D1 ledger head is not 0142",()=>{
  const sources={...files,"0141_some_other.sql":"CREATE TABLE prior(id TEXT);",[structuralName]:structuralSql};
  assert.throws(()=>run(sources,Object.keys(sources).filter(n=>n!==structuralName)),/requires explicit migration admission/);
});

test("PAP-1061 does not allow unrelated DROP TABLE with admitted 0143",()=>{
  const sources={...admittedPrefix,[structuralName]:structuralSql,"0144_bad.sql":"DROP TABLE access_users;"};
  assert.throws(()=>run(sources,admittedLedger),/requires explicit migration admission/);
});
