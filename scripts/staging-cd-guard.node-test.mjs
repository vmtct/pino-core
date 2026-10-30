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

// PAP-1111: 0146 is the only authorized structural operation following 0145.
const noteMigrationName = "0146_workforce_shift_note_only_edit.sql";
const noteMigrationSql = readFileSync(new URL("../migrations/" + noteMigrationName, import.meta.url), "utf8");
const noteBefore = {...files, "0145_optional_workforce_shift_assignment_note.sql":"ALTER TABLE workforce_shift_assignments ADD COLUMN note TEXT;"};
const noteLedger = Object.keys(noteBefore);

test("PAP-1111 admits only the exact 0146 migration immediately after 0145",()=>{
  const result = run({...noteBefore,[noteMigrationName]:noteMigrationSql},noteLedger);
  assert.deepEqual(result.pending,[noteMigrationName]);
  assert.equal(result.result,"PASS");
});

test("PAP-1111 fails closed on any change to admitted 0146 SQL",()=>{
  const sources={...noteBefore,[noteMigrationName]:noteMigrationSql+"\n-- mutation"};
  assert.throws(()=>run(sources,noteLedger),/requires explicit migration admission/);
});

test("PAP-1111 denies 0146 without immediately preceding 0145",()=>{
  const sources={...files,"0144_prior.sql":"CREATE TABLE prior(id TEXT);",[noteMigrationName]:noteMigrationSql};
  assert.throws(()=>run(sources,Object.keys(sources).filter(x=>x!==noteMigrationName)),/requires explicit migration admission/);
});

test("PAP-1111 admitted 0146 never admits unrelated structural changes",()=>{
  const sources={...noteBefore,[noteMigrationName]:noteMigrationSql,"0147_bad.sql":"DROP TRIGGER access_permissions_guard;"};
  assert.throws(()=>run(sources,noteLedger),/requires explicit migration admission/);
});

// PAP-1162: one-use walk-in Pass admission after actual staging D1 clone rehearsal.
const walkinName = "0147_open_studio_walkin_passes.sql";
const walkinSql = readFileSync(new URL("../migrations/" + walkinName, import.meta.url), "utf8");
const walkinPrior = {...files, "0146_workforce_shift_note_only_edit.sql":"CREATE TABLE note_registry(id TEXT PRIMARY KEY);"};
const walkinLedger = Object.keys(walkinPrior);

test("PAP-1162 admits exact 0147 only after 0146 ledger head",()=>{
  const result=run({...walkinPrior,[walkinName]:walkinSql},walkinLedger);
  assert.deepEqual(result.pending,[walkinName]);
  assert.equal(result.result,"PASS");
});
test("PAP-1162 fails closed on any 0147 SQL-byte drift",()=>{
  assert.throws(()=>run({...walkinPrior,[walkinName]:walkinSql+"\n-- unauthorized drift"},walkinLedger),/requires explicit migration admission/);
});
test("PAP-1162 rejects 0147 when D1 ledger head is not 0146",()=>{
  const wrong={...files,"0145_optional_workforce_shift_assignment_note.sql":"CREATE TABLE prior(id TEXT);"};
  assert.throws(()=>run({...wrong,[walkinName]:walkinSql},Object.keys(wrong)),/requires explicit migration admission/);
});
test("PAP-1162 never permits unrelated destructive migration after 0147",()=>{
  const sources={...walkinPrior,[walkinName]:walkinSql,"0148_unapproved.sql":"DROP TABLE parent_users;"};
  assert.throws(()=>run(sources,walkinLedger),/requires explicit migration admission/);
});

// PAP-1175: exact-byte Pinoria Item structural migration after D1 clone rehearsal.
const itemMigrationName = "0148_pinoria_items_v1.sql";
const itemMigrationSql = readFileSync(new URL("../migrations/" + itemMigrationName, import.meta.url), "utf8");
const itemPrior = {...files, "0147_open_studio_walkin_passes.sql":"CREATE TABLE prior_walkin(id TEXT PRIMARY KEY);"};
const itemLedger = Object.keys(itemPrior);

test("PAP-1175 admits exact 0148 only when ledger ends at 0147",()=>{
  const result=run({...itemPrior,[itemMigrationName]:itemMigrationSql},itemLedger);
  assert.deepEqual(result.pending,[itemMigrationName]);
  assert.equal(result.result,"PASS");
});

test("PAP-1175 denies byte drift in Item structural migration",()=>{
  assert.throws(()=>run({...itemPrior,[itemMigrationName]:itemMigrationSql+"\n-- altered"},itemLedger),/requires explicit migration admission/);
});

test("PAP-1175 denies Item structural migration without 0147 prior head",()=>{
  const wrong={...files,"0146_workforce_shift_note_only_edit.sql":"CREATE TABLE note(id TEXT);"};
  assert.throws(()=>run({...wrong,[itemMigrationName]:itemMigrationSql},Object.keys(wrong)),/requires explicit migration admission/);
});

test("PAP-1175 admission never permits an unrelated destructive migration",()=>{
  const sources={...itemPrior,[itemMigrationName]:itemMigrationSql,"0149_bad.sql":"DROP TABLE access_users;"};
  assert.throws(()=>run(sources,itemLedger),/requires explicit migration admission/);
});

test("PAP-1175 rejects renamed copy of exact Item migration",()=>{
  const sources={...itemPrior,"0148_different.sql":itemMigrationSql};
  assert.throws(()=>run(sources,itemLedger),/requires explicit migration admission/);
});
