import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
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

// PAP-1227: explicit exact-byte 0149 admission after real Staging clone rehearsal.
// No CREATE TRIGGER broad admission; previous ledger head and bytes are pinned.
const assignmentMigrationName = "0149_student_mission_assignments.sql";
const assignmentMigrationSql = readFileSync(
  new URL("../migrations/" + assignmentMigrationName, import.meta.url), "utf8"
);
const assignmentPrior = {
  ...files,
  "0148_pinoria_items_v1.sql": "CREATE TABLE preceding_item(id TEXT PRIMARY KEY);"
};
const assignmentLedger = Object.keys(assignmentPrior);

test("PAP-1227 admits exact 0149 only after staging head 0148", () => {
  const result = run({...assignmentPrior, [assignmentMigrationName]:assignmentMigrationSql}, assignmentLedger);
  assert.deepEqual(result.pending, [assignmentMigrationName]);
  assert.equal(result.result, "PASS");
});
test("PAP-1227 forbids 0149 SQL byte drift including a comment", () => {
  const sources={...assignmentPrior, [assignmentMigrationName]:assignmentMigrationSql+"\\n-- unapproved drift"};
  assert.throws(()=>run(sources,assignmentLedger),/requires explicit migration admission/);
});
test("PAP-1227 denies 0149 without immediately preceding ledger 0148", () => {
  const wrong={...files, "0147_open_studio_walkin_passes.sql":"CREATE TABLE older(id TEXT);"};
  assert.throws(()=>run({...wrong,[assignmentMigrationName]:assignmentMigrationSql},Object.keys(wrong)),
    /requires explicit migration admission/);
});
test("PAP-1227 denies renamed 0149 SQL despite identical bytes", () => {
  const renamed={...assignmentPrior, "0149_renamed.sql":assignmentMigrationSql};
  assert.throws(()=>run(renamed,assignmentLedger),/requires explicit migration admission/);
});
test("PAP-1227 does not admit unrelated destructive migration after exact 0149", () => {
  const sources={...assignmentPrior,[assignmentMigrationName]:assignmentMigrationSql,
    "0150_bad.sql":"DELETE FROM student_profiles;"};
  assert.throws(()=>run(sources,assignmentLedger),/requires explicit migration admission/);
});
test("PAP-1227 rejects after-mode receipt when 0149 is not actually applied", () => {
  const sources={...assignmentPrior,[assignmentMigrationName]:assignmentMigrationSql};
  assert.throws(()=>run(sources,assignmentLedger,"after"),/not all migrations applied/);
});
test("PAP-1227 after mode succeeds on full prefix including 0149", () => {
  const sources={...assignmentPrior,[assignmentMigrationName]:assignmentMigrationSql};
  assert.equal(run(sources,Object.keys(sources),"after").result,"PASS");
});

 // PAP-1236: exact 0150 admission after read-only Staging D1 clone rehearsal.
 // Previous 0149 ledger, SQL bytes and pending position must all match.
 const parentProofName="0150_open_studio_parent_center_proofs.sql";
 const parentProofSql=readFileSync(new URL("../migrations/"+parentProofName,import.meta.url),"utf8");
 const parentProofPrior={...files,"0149_student_mission_assignments.sql":"CREATE TABLE prior_mission(id TEXT PRIMARY KEY);"};
 const parentProofLedger=Object.keys(parentProofPrior);
 test("PAP-1236 admits only exact 0150 after Staging ledger 0149",()=>{
  const v=run({...parentProofPrior,[parentProofName]:parentProofSql},parentProofLedger);
  assert.deepEqual(v.pending,[parentProofName]);
  assert.equal(v.result,"PASS");
 });
 test("PAP-1236 rejects 0150 byte drift, even comment changes",()=>{
  assert.throws(()=>run({...parentProofPrior,[parentProofName]:parentProofSql+"\n-- unreviewed drift"},parentProofLedger),/requires explicit migration admission/);
 });
 test("PAP-1236 refuses 0150 if immediately preceding ledger is not 0149",()=>{
  const wrong={...files,"0148_pinoria_items_v1.sql":"CREATE TABLE prior(id TEXT);"};
  assert.throws(()=>run({...wrong,[parentProofName]:parentProofSql},Object.keys(wrong)),/requires explicit migration admission/);
 });
 test("PAP-1236 refuses renamed copy of exact 0150",()=>{
  assert.throws(()=>run({...parentProofPrior,"0150_renamed.sql":parentProofSql},parentProofLedger),/requires explicit migration admission/);
 });
 test("PAP-1236 does not admit unrelated structural or destructive migration",()=>{
  const source={...parentProofPrior,[parentProofName]:parentProofSql,"0151_danger.sql":"DROP TABLE parent_users;"};
  assert.throws(()=>run(source,parentProofLedger),/requires explicit migration admission/);
 });
 test("PAP-1236 after mode requires 0150 applied and accepts exact completed prefix",()=>{
  const sources={...parentProofPrior,[parentProofName]:parentProofSql};
  assert.throws(()=>run(sources,parentProofLedger,"after"),/not all migrations applied/);
  assert.equal(run(sources,Object.keys(sources),"after").result,"PASS");
 });

// PAP-1237: real private Staging D1 clone confirmed 0150 is the current head.
// The 0151 financial trigger replacement must remain exact-byte/previous-head
// admitted only; no generic DROP TRIGGER or unknown migration bypass.
const billingMigrationName="0151_open_studio_walkin_billing.sql";
const billingMigrationSql=readFileSync(new URL("../migrations/"+billingMigrationName,import.meta.url),"utf8");
const billingPrior={...files,"0150_open_studio_parent_center_proofs.sql":"CREATE TABLE preceding_proof(id TEXT PRIMARY KEY);"};
const billingLedger=Object.keys(billingPrior);
test("PAP-1237 admits only exact 0151 after Staging ledger 0150",()=>{
  const result=run({...billingPrior,[billingMigrationName]:billingMigrationSql},billingLedger);
  assert.deepEqual(result.pending,[billingMigrationName]);
  assert.equal(result.result,"PASS");
});
test("PAP-1237 denies any 0151 SQL byte drift",()=>{
  assert.throws(()=>run({...billingPrior,[billingMigrationName]:billingMigrationSql+"\n-- drift"},billingLedger),/requires explicit migration admission/);
});
test("PAP-1237 refuses financial migration when 0150 is not the prior head",()=>{
  const wrong={...files,"0149_student_mission_assignments.sql":"CREATE TABLE preceding_mission(id TEXT);"};
  assert.throws(()=>run({...wrong,[billingMigrationName]:billingMigrationSql},Object.keys(wrong)),/requires explicit migration admission/);
});
test("PAP-1237 rejects renamed 0151 even with identical SQL bytes",()=>{
  assert.throws(()=>run({...billingPrior,"0151_renamed.sql":billingMigrationSql},billingLedger),/requires explicit migration admission/);
});
test("PAP-1237 does not allow unrelated destructive migration after exact 0151",()=>{
  const sources={...billingPrior,[billingMigrationName]:billingMigrationSql,"0152_bad.sql":"DROP TRIGGER IF EXISTS billing_payment_guard;"};
  assert.throws(()=>run(sources,billingLedger),/requires explicit migration admission/);
});
test("PAP-1237 after mode fails before 0151 but passes after exact ledger",()=>{
  const sources={...billingPrior,[billingMigrationName]:billingMigrationSql};
  assert.throws(()=>run(sources,billingLedger,"after"),/not all migrations applied/);
  assert.equal(run(sources,Object.keys(sources),"after").result,"PASS");
});

// PAP-1238: exact two-file Classroom Diary migration admission after REAL
// 0151 Billing ledger head; proven on read-only Staging 0150 clone with exact
// admitted 0151 applied in memory. Generic CREATE TRIGGER remains denied.
const diaryParentName="0152_learning_path_diaries_v18b.sql";
const diaryMediaName="0153_learning_path_diary_private_evidence.sql";
const diaryParentSql=readFileSync(new URL("../migrations/"+diaryParentName,import.meta.url),"utf8");
const diaryMediaSql=readFileSync(new URL("../migrations/"+diaryMediaName,import.meta.url),"utf8");
const diaryPrior={...billingPrior,[billingMigrationName]:billingMigrationSql};
const diaryLedger=Object.keys(diaryPrior);
const diarySources={...diaryPrior,[diaryParentName]:diaryParentSql,[diaryMediaName]:diaryMediaSql};

test("PAP-1238 admits exact Diary 0152+0153 pair after ACTUAL ledger 0151",()=>{
 const r=run(diarySources,diaryLedger);
 assert.deepEqual(r.pending,[diaryParentName,diaryMediaName]);
 assert.equal(r.result,"PASS");
});
test("PAP-1238 refuses Diary 0152 while Billing 0151 remains pending",()=>{
 assert.throws(()=>run(diarySources,billingLedger),/requires exact Diary pair/);
});
test("PAP-1238 denies byte drift in Diary parent migration",()=>{
 assert.throws(()=>run({...diarySources,[diaryParentName]:diaryParentSql+"\n-- tampered"},diaryLedger),
  /requires exact Diary pair/);
});
test("PAP-1238 denies byte drift in private evidence migration",()=>{
 assert.throws(()=>run({...diarySources,[diaryMediaName]:diaryMediaSql+"\n-- tampered"},diaryLedger),
  /requires exact Diary pair/);
});
test("PAP-1238 denies renaming Diary SQL even when bytes match",()=>{
 const renamed={...diaryPrior,"0152_renamed_diary.sql":diaryParentSql,[diaryMediaName]:diaryMediaSql};
 assert.throws(()=>run(renamed,diaryLedger),/requires explicit migration admission/);
});
test("PAP-1238 refuses parent-only structural migration without evidence pair",()=>{
 const sources={...diaryPrior,[diaryParentName]:diaryParentSql};
 assert.throws(()=>run(sources,diaryLedger),/requires exact Diary pair/);
});
test("PAP-1238 allows exact 0153 only to recover an already-applied 0152 ledger",()=>{
 const alreadyApplied=[...diaryLedger,diaryParentName];
 const r=run(diarySources,alreadyApplied);
 assert.deepEqual(r.pending,[diaryMediaName]);
 assert.equal(r.result,"PASS");
});
test("PAP-1238 refuses 0153 media alone when 0152 is not applied",()=>{
 const sources={...diaryPrior,[diaryMediaName]:diaryMediaSql};
 assert.throws(()=>run(sources,diaryLedger),/requires exact Diary pair/);
});
test("PAP-1238 does not admit an unrelated DROP following exact Diary pair",()=>{
 assert.throws(()=>run({...diarySources,"0154_unapproved.sql":"DROP TABLE payment_transactions;"},diaryLedger),
  /requires explicit migration admission/);
});
test("PAP-1238 after-mode insists both Diary migrations are in D1 ledger",()=>{
 assert.throws(()=>run(diarySources,diaryLedger,"after"),/not all migrations applied/);
 assert.equal(run(diarySources,[...diaryLedger,diaryParentName,diaryMediaName],"after").result,"PASS");
});

// PAP-1250 exact 0156 admission only after upstream 0154/0155 are applied and private rehearsal.
const optionalShiftName="0156_open_studio_pass_optional_shift.sql";
const optionalShiftSql=readFileSync(new URL("../migrations/"+optionalShiftName,import.meta.url),"utf8");
const pinoriaVariantName="0154_pinoria_item_variant_relation.sql";
const pinoriaSetName="0155_pinoria_set_item_and_members.sql";
const pinoriaVariantSql=readFileSync(new URL("../migrations/"+pinoriaVariantName,import.meta.url),"utf8");
const pinoriaSetSql=readFileSync(new URL("../migrations/"+pinoriaSetName,import.meta.url),"utf8");
const optionalShiftPrior={...diarySources,[pinoriaVariantName]:pinoriaVariantSql,[pinoriaSetName]:pinoriaSetSql};
const optionalShiftLedger=Object.keys(optionalShiftPrior);
const optionalShiftSources={...optionalShiftPrior,[optionalShiftName]:optionalShiftSql};
test("PAP-1250 admits exact clone-rehearsed 0156 after real 0155",()=>{
  const result=run(optionalShiftSources,optionalShiftLedger);
  assert.deepEqual(result.pending,[optionalShiftName]);
  assert.equal(result.result,"PASS");
});
test("PAP-1250 denies 0156 while predecessor migrations remain unapplied",()=>{
  assert.throws(()=>run(optionalShiftSources,diaryLedger),/requires explicit migration admission|requires exact Diary pair|requires exact Pinoria S2 pair/);
});
test("PAP-1250 holds current Staging 0153 while upstream 0154/0155 remain unadmitted",()=>{
  assert.throws(()=>run(optionalShiftSources,Object.keys(diarySources)),/requires explicit migration admission/);
});
test("PAP-1250 denies unauthorized 0156 byte drift",()=>{
  assert.throws(()=>run({...optionalShiftSources,[optionalShiftName]:optionalShiftSql+"\n-- tampered"},optionalShiftLedger),/requires explicit migration admission/);
});
test("PAP-1250 denies renamed 0156 or following destructive unrelated DDL",()=>{
  assert.throws(()=>run({...optionalShiftPrior,"0156_wrong_name.sql":optionalShiftSql},optionalShiftLedger),/requires explicit migration admission/);
  assert.throws(()=>run({...optionalShiftSources,"0157_rogue.sql":"DROP TABLE student_profiles;"},optionalShiftLedger),/requires explicit migration admission/);
});
test("PAP-1250 after-mode requires D1 ledger to contain applied 0156",()=>{
  assert.throws(()=>run(optionalShiftSources,optionalShiftLedger,"after"),/not all migrations applied/);
  assert.equal(run(optionalShiftSources,[...optionalShiftLedger,optionalShiftName],"after").result,"PASS");
});

// PAP-1226: exact staged Pinoria S2 0154+0155 pair and safe partial-ledger recovery.
const pinoriaS2First="0154_pinoria_item_variant_relation.sql";
const pinoriaS2Second="0155_pinoria_set_item_and_members.sql";
const pinoriaS2FirstSql=readFileSync(new URL("../migrations/"+pinoriaS2First,import.meta.url),"utf8");
const pinoriaS2SecondSql=readFileSync(new URL("../migrations/"+pinoriaS2Second,import.meta.url),"utf8");
const pinoriaS2Prior={...diarySources};
const pinoriaS2Ledger=Object.keys(pinoriaS2Prior);
const pinoriaS2Sources={...pinoriaS2Prior,[pinoriaS2First]:pinoriaS2FirstSql,[pinoriaS2Second]:pinoriaS2SecondSql};
test("PAP-1226 admits exact Pinoria 0154+0155 only after Staging 0153",()=>{
 const result=run(pinoriaS2Sources,pinoriaS2Ledger);
 assert.deepEqual(result.pending,[pinoriaS2First,pinoriaS2Second]);
 assert.equal(result.result,"PASS");
});
test("PAP-1226 denies incomplete first-only structural 0154",()=>{
 assert.throws(()=>run({...pinoriaS2Prior,[pinoriaS2First]:pinoriaS2FirstSql},pinoriaS2Ledger),/requires exact Pinoria S2 pair/);
});
test("PAP-1226 denies second-only 0155 without first actual ledger",()=>{
 assert.throws(()=>run({...pinoriaS2Prior,[pinoriaS2Second]:pinoriaS2SecondSql},pinoriaS2Ledger),/requires exact Pinoria S2 pair/);
});
test("PAP-1226 allows 0155 recovery only after 0154 actually applied",()=>{
 const ledger=[...pinoriaS2Ledger,pinoriaS2First];
 const result=run(pinoriaS2Sources,ledger);
 assert.deepEqual(result.pending,[pinoriaS2Second]);
 assert.equal(result.result,"PASS");
});
test("PAP-1226 refuses tampered 0154 bytes",()=>{
 const src={...pinoriaS2Sources,[pinoriaS2First]:pinoriaS2FirstSql+"\n-- unauthorized"};
 assert.throws(()=>run(src,pinoriaS2Ledger),/requires exact Pinoria S2 pair/);
});
test("PAP-1226 refuses tampered 0155 bytes for pair and recovery",()=>{
 const src={...pinoriaS2Sources,[pinoriaS2Second]:pinoriaS2SecondSql+"\n-- unauthorized"};
 assert.throws(()=>run(src,pinoriaS2Ledger),/requires exact Pinoria S2 pair/);
 assert.throws(()=>run(src,[...pinoriaS2Ledger,pinoriaS2First]),/requires exact Pinoria S2 pair/);
});
test("PAP-1226 refuses renamed 0155 with identical content",()=>{
 const src={...pinoriaS2Prior,[pinoriaS2First]:pinoriaS2FirstSql,"0155_renamed.sql":pinoriaS2SecondSql};
 assert.throws(()=>run(src,pinoriaS2Ledger),/requires exact Pinoria S2 pair/);
});
test("PAP-1226 refuses additional unrelated destructive SQL after exact pair",()=>{
 const src={...pinoriaS2Sources,"0156_unapproved.sql":"DROP TABLE student_profiles;"};
 assert.throws(()=>run(src,pinoriaS2Ledger),/requires explicit migration admission/);
});
test("PAP-1226 after mode requires both 0154 and 0155 in actual ledger",()=>{
 assert.throws(()=>run(pinoriaS2Sources,pinoriaS2Ledger,"after"),/not all migrations applied/);
 assert.throws(()=>run(pinoriaS2Sources,[...pinoriaS2Ledger,pinoriaS2First],"after"),/not all migrations applied/);
 assert.equal(run(pinoriaS2Sources,[...pinoriaS2Ledger,pinoriaS2First,pinoriaS2Second],"after").result,"PASS");
});


// PAP-1268 / PAP-1064: exact-byte 0157 admission after isolated real Staging D1 clone.
// Retains W3 manual FORCE_LOCKED; guard must not allow generic CREATE TRIGGER.
const globalWeekName="0157_workforce_global_week_lock.sql";
const globalWeekSql=readFileSync(new URL("../migrations/"+globalWeekName,import.meta.url),"utf8");
const globalWeekPrior={...optionalShiftSources};
const globalWeekLedger=Object.keys(globalWeekPrior);
const globalWeekSources={...globalWeekPrior,[globalWeekName]:globalWeekSql};

test("PAP-1268 admits only exact 0157 after real Staging head 0156",()=>{
  const receipt=run(globalWeekSources,globalWeekLedger);
  assert.deepEqual(receipt.pending,[globalWeekName]);
  assert.equal(receipt.result,"PASS");
});
test("PAP-1268 refuses 0157 while predecessor 0156 is unapplied",()=>{
  assert.throws(()=>run(globalWeekSources,optionalShiftLedger),/requires explicit migration admission/);
});
test("PAP-1268 rejects even comment-only byte drift in 0157",()=>{
  assert.throws(()=>run({...globalWeekPrior,[globalWeekName]:globalWeekSql+"\n-- extra"},globalWeekLedger),/requires explicit migration admission/);
});
test("PAP-1268 rejects renamed 0157 even with identical SQL",()=>{
  assert.throws(()=>run({...globalWeekPrior,"0157_renamed.sql":globalWeekSql},globalWeekLedger),/requires explicit migration admission/);
});
test("PAP-1268 never admits an unrelated structural 0158 via 0157 exception",()=>{
  const next={...globalWeekSources,"0158_rogue.sql":"CREATE TRIGGER rogue_guard AFTER INSERT ON access_users BEGIN SELECT 1; END;"};
  assert.throws(()=>run(next,globalWeekLedger),/requires explicit migration admission/);
});
test("PAP-1268 requires 0157 actually applied for after receipt",()=>{
  assert.throws(()=>run(globalWeekSources,globalWeekLedger,"after"),/not all migrations applied/);
  assert.equal(run(globalWeekSources,[...globalWeekLedger,globalWeekName],"after").result,"PASS");
});


// PAP-1277: no 0158 migration file is shipped with this guard-only PR.
// Pin the exact future SQL fixture here; when the R2 migration lands in main,
// also compare its actual source bytes. An unrelated 0158 never inherits approval.
const hoTemplateMigrationName = "0158_ho_shift_template_metadata_guard.sql";
const hoTemplateMigrationSql = String.raw`-- PAP-1235: permit HO-owned Shift Template metadata edit with guarded history.
-- Replaces only the original 0013 status-only trigger; never mutate applied migrations.
-- Shift identity, Center, creation provenance and delete remain immutable.
-- Time windows already referenced by ANY assignment (including cancelled)
-- or availability history must not change. Label/code may be corrected via
-- source-owned HO CAS + idempotent audit, not direct BO mutation.
PRAGMA foreign_keys = ON;

DROP TRIGGER workforce_shift_template_status_only;

CREATE TRIGGER workforce_shift_template_status_only
BEFORE UPDATE ON workforce_shift_templates
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_IMMUTABLE')
  WHERE NEW.id <> OLD.id
     OR NEW.center_id <> OLD.center_id
     OR NEW.created_at <> OLD.created_at;

  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_REFERENCED')
  WHERE (NEW.start_local_time <> OLD.start_local_time
     OR NEW.end_local_time <> OLD.end_local_time)
    AND (
      EXISTS (
        SELECT 1 FROM workforce_shift_assignments a
        WHERE a.shift_template_id = OLD.id
      )
      OR EXISTS (
        SELECT 1 FROM workforce_availability_items ai
        WHERE ai.shift_template_id = OLD.id
      )
    );
END;
`;
const hoTemplateMigrationSha = "d425f186a93a7a7454d73a69c6494eac6760a2182ef96d78694856f4d4753237";
const hoTemplatePrior = globalWeekSources;
const hoTemplateLedger = Object.keys(hoTemplatePrior);
const hoTemplateSources = {...hoTemplatePrior,[hoTemplateMigrationName]:hoTemplateMigrationSql};
test("PAP-1277 source fixture pins exact audited 0158 SHA and adopted file bytes",()=>{
  assert.equal(createHash("sha256").update(hoTemplateMigrationSql).digest("hex"),hoTemplateMigrationSha);
  const sourceUrl=new URL("../migrations/"+hoTemplateMigrationName,import.meta.url);
  // Guard-only PR does not introduce the migration file; R2 PR introduces it.
  try {
    const source=readFileSync(sourceUrl,"utf8");
    assert.equal(source,hoTemplateMigrationSql);
  } catch(err) {
    if(err?.code!=="ENOENT") throw err;
  }
});
test("PAP-1277 admits only 0158 after real applied Staging 0157",()=>{
  const receipt=run(hoTemplateSources,hoTemplateLedger);
  assert.deepEqual(receipt.pending,[hoTemplateMigrationName]);
  assert.equal(receipt.result,"PASS");
});
test("PAP-1277 refuses 0158 if predecessor 0157 is pending",()=>{
  assert.throws(()=>run(hoTemplateSources,globalWeekLedger),/requires explicit migration admission/);
});
test("PAP-1277 rejects 0158 byte drift, including a comment",()=>{
  assert.throws(()=>run({...hoTemplatePrior,[hoTemplateMigrationName]:hoTemplateMigrationSql+"\n-- unauthorized"},hoTemplateLedger),/requires explicit migration admission/);
});
test("PAP-1277 rejects renamed 0158 despite identical SQL",()=>{
  assert.throws(()=>run({...hoTemplatePrior,"0158_renamed.sql":hoTemplateMigrationSql},hoTemplateLedger),/requires explicit migration admission/);
});
test("PAP-1277 does not admit arbitrary following trigger change",()=>{
  const next={...hoTemplateSources,"0159_rogue.sql":"DROP TRIGGER workforce_shift_assignment_no_delete;"};
  assert.throws(()=>run(next,hoTemplateLedger),/requires explicit migration admission/);
});
test("PAP-1277 after-mode requires 0158 actually applied",()=>{
  assert.throws(()=>run(hoTemplateSources,hoTemplateLedger,"after"),/not all migrations applied/);
  assert.equal(run(hoTemplateSources,[...hoTemplateLedger,hoTemplateMigrationName],"after").result,"PASS");
});

// PAP-1282 / PAP-1254: guarded schema-only 0159 admission after real applied Workforce 0158.
// No raw Staging D1 export retained. SQL fixture copied verbatim and pinned to clone-tested SHA.
const diaryLinkMigrationName = "0159_learning_path_diary_mission_links.sql";
const diaryLinkMigrationSql = String.raw`-- PAP-1254 / Epic PAP-727: OPTIONAL, explicit, source-owned Diary -> Mission link.
-- No existing Diary is rewritten, linked or required to have a Mission.
-- Links are not results/progression; they do not backfill legacy diary-owned mission children.
-- This is SCHEMA ONLY; no application writer/consumer is authorized by applying it.
CREATE TABLE learning_path_diary_mission_links (
 id TEXT PRIMARY KEY NOT NULL,
 diary_id TEXT NOT NULL REFERENCES learning_path_diaries(id) ON DELETE RESTRICT,
 center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
 student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
 mission_id TEXT NOT NULL REFERENCES learning_missions(id) ON DELETE RESTRICT,
 assignment_id TEXT REFERENCES student_mission_assignments(id) ON DELETE RESTRICT,
 linked_at TEXT NOT NULL CHECK(length(trim(linked_at))>0),
 linked_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 idempotency_key TEXT NOT NULL CHECK(length(trim(idempotency_key)) BETWEEN 8 AND 120),
 UNIQUE(diary_id, mission_id),
 UNIQUE(linked_by_user_id, idempotency_key)
);
CREATE INDEX idx_path_diary_link_mission
 ON learning_path_diary_mission_links(mission_id, diary_id);
CREATE INDEX idx_path_diary_link_assignment
 ON learning_path_diary_mission_links(assignment_id, linked_at)
 WHERE assignment_id IS NOT NULL;
CREATE INDEX idx_path_diary_link_center_student
 ON learning_path_diary_mission_links(center_id, student_profile_id, linked_at DESC);

-- Center and Student are provenance, never arbitrary client-supplied authorization.
-- ACTIVE/READY checked only at the moment of link admission; historical links
-- survive later catalog archival and assignment cancellation.
CREATE TRIGGER path_diary_link_admission BEFORE INSERT ON learning_path_diary_mission_links
BEGIN
 SELECT RAISE(ABORT,'DIARY_LINK_CENTER_STUDENT_MISMATCH')
 WHERE NOT EXISTS (
   SELECT 1 FROM learning_path_diaries d
   WHERE d.id=NEW.diary_id AND d.center_id=NEW.center_id
     AND d.student_id=NEW.student_profile_id
 );
 SELECT RAISE(ABORT,'DIARY_LINK_MISSION_NOT_ELIGIBLE')
 WHERE NOT EXISTS (
   SELECT 1 FROM learning_path_diaries d
   JOIN learning_missions m ON m.id=NEW.mission_id
   WHERE d.id=NEW.diary_id AND m.status='ACTIVE'
     AND m.reconciliation_status='READY'
     AND (m.path_program_id=d.path_key OR m.path_key_snapshot=d.path_key)
 );
 SELECT RAISE(ABORT,'DIARY_LINK_ASSIGNMENT_SCOPE_MISMATCH')
 WHERE NEW.assignment_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM learning_path_diaries d
   JOIN student_mission_assignments a ON a.id=NEW.assignment_id
   WHERE d.id=NEW.diary_id AND a.status='ASSIGNED'
     AND a.center_id=d.center_id AND a.student_profile_id=d.student_id
     AND a.mission_id=NEW.mission_id
     AND (a.context_key='' OR a.context_key=d.teaching_context_key)
 );
END;
CREATE TRIGGER path_diary_link_identity_immutable
 BEFORE UPDATE ON learning_path_diary_mission_links
BEGIN SELECT RAISE(ABORT,'DIARY_LINK_IMMUTABLE'); END;
CREATE TRIGGER path_diary_link_no_delete
 BEFORE DELETE ON learning_path_diary_mission_links
BEGIN SELECT RAISE(ABORT,'DIARY_LINK_DELETE_DENIED'); END;
`;
const diaryLinkMigrationSha = "37059550df7fe87bc752e55d40b0ffb04186650ed14e95bef3e22adebdb98efb";
const diaryLinkPrior = hoTemplateSources;
const diaryLinkLedger = Object.keys(diaryLinkPrior);
const diaryLinkSources = {...diaryLinkPrior,[diaryLinkMigrationName]:diaryLinkMigrationSql};
test("PAP-1282 fixture pins clone-rehearsed 0159 SHA and adopted source bytes",()=>{
  assert.equal(createHash("sha256").update(diaryLinkMigrationSql).digest("hex"),diaryLinkMigrationSha);
  const sourceUrl=new URL("../migrations/"+diaryLinkMigrationName,import.meta.url);
  try { assert.equal(readFileSync(sourceUrl,"utf8"),diaryLinkMigrationSql); }
  catch(err) { if(err?.code!=="ENOENT") throw err; }
});
test("PAP-1282 admits only exact 0159 after REAL applied Workforce 0158",()=>{
  const result=run(diaryLinkSources,diaryLinkLedger);
  assert.deepEqual(result.pending,[diaryLinkMigrationName]);
  assert.equal(result.result,"PASS");
});
test("PAP-1282 refuses 0159 if Workforce 0158 is merely pending",()=>{
  assert.throws(()=>run(diaryLinkSources,hoTemplateLedger),/requires explicit migration admission/);
});
test("PAP-1282 rejects 0159 comment-only byte drift",()=>{
  const src={...diaryLinkPrior,[diaryLinkMigrationName]:diaryLinkMigrationSql+"\n-- unauthorized"};
  assert.throws(()=>run(src,diaryLinkLedger),/requires explicit migration admission/);
});
test("PAP-1282 rejects renamed 0159 even with identical SQL",()=>{
  const src={...diaryLinkPrior,"0159_renamed.sql":diaryLinkMigrationSql};
  assert.throws(()=>run(src,diaryLinkLedger),/requires explicit migration admission/);
});
test("PAP-1282 refuses unrelated destructive successor after exact 0159",()=>{
  const src={...diaryLinkSources,"0160_rogue.sql":"DROP TRIGGER path_diary_link_no_delete;"};
  assert.throws(()=>run(src,diaryLinkLedger),/requires explicit migration admission/);
});
test("PAP-1282 after mode requires actual applied 0159 in ledger",()=>{
  assert.throws(()=>run(diaryLinkSources,diaryLinkLedger,"after"),/not all migrations applied/);
  assert.equal(run(diaryLinkSources,[...diaryLinkLedger,diaryLinkMigrationName],"after").result,"PASS");
});
// PAP-1283 / Epic PAP-1188: 0160 Center Enrollment trigger repair only AFTER Diary 0159.
const pap1283DiaryName="0159_learning_path_diary_mission_links.sql";
const pap1283DiarySql="-- PAP-1254 / Epic PAP-727: OPTIONAL, explicit, source-owned Diary -> Mission link.\n-- No existing Diary is rewritten, linked or required to have a Mission.\n-- Links are not results/progression; they do not backfill legacy diary-owned mission children.\n-- This is SCHEMA ONLY; no application writer/consumer is authorized by applying it.\nCREATE TABLE learning_path_diary_mission_links (\n id TEXT PRIMARY KEY NOT NULL,\n diary_id TEXT NOT NULL REFERENCES learning_path_diaries(id) ON DELETE RESTRICT,\n center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,\n student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,\n mission_id TEXT NOT NULL REFERENCES learning_missions(id) ON DELETE RESTRICT,\n assignment_id TEXT REFERENCES student_mission_assignments(id) ON DELETE RESTRICT,\n linked_at TEXT NOT NULL CHECK(length(trim(linked_at))>0),\n linked_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,\n idempotency_key TEXT NOT NULL CHECK(length(trim(idempotency_key)) BETWEEN 8 AND 120),\n UNIQUE(diary_id, mission_id),\n UNIQUE(linked_by_user_id, idempotency_key)\n);\nCREATE INDEX idx_path_diary_link_mission\n ON learning_path_diary_mission_links(mission_id, diary_id);\nCREATE INDEX idx_path_diary_link_assignment\n ON learning_path_diary_mission_links(assignment_id, linked_at)\n WHERE assignment_id IS NOT NULL;\nCREATE INDEX idx_path_diary_link_center_student\n ON learning_path_diary_mission_links(center_id, student_profile_id, linked_at DESC);\n\n-- Center and Student are provenance, never arbitrary client-supplied authorization.\n-- ACTIVE/READY checked only at the moment of link admission; historical links\n-- survive later catalog archival and assignment cancellation.\nCREATE TRIGGER path_diary_link_admission BEFORE INSERT ON learning_path_diary_mission_links\nBEGIN\n SELECT RAISE(ABORT,'DIARY_LINK_CENTER_STUDENT_MISMATCH')\n WHERE NOT EXISTS (\n   SELECT 1 FROM learning_path_diaries d\n   WHERE d.id=NEW.diary_id AND d.center_id=NEW.center_id\n     AND d.student_id=NEW.student_profile_id\n );\n SELECT RAISE(ABORT,'DIARY_LINK_MISSION_NOT_ELIGIBLE')\n WHERE NOT EXISTS (\n   SELECT 1 FROM learning_path_diaries d\n   JOIN learning_missions m ON m.id=NEW.mission_id\n   WHERE d.id=NEW.diary_id AND m.status='ACTIVE'\n     AND m.reconciliation_status='READY'\n     AND (m.path_program_id=d.path_key OR m.path_key_snapshot=d.path_key)\n );\n SELECT RAISE(ABORT,'DIARY_LINK_ASSIGNMENT_SCOPE_MISMATCH')\n WHERE NEW.assignment_id IS NOT NULL AND NOT EXISTS (\n   SELECT 1 FROM learning_path_diaries d\n   JOIN student_mission_assignments a ON a.id=NEW.assignment_id\n   WHERE d.id=NEW.diary_id AND a.status='ASSIGNED'\n     AND a.center_id=d.center_id AND a.student_profile_id=d.student_id\n     AND a.mission_id=NEW.mission_id\n     AND (a.context_key='' OR a.context_key=d.teaching_context_key)\n );\nEND;\nCREATE TRIGGER path_diary_link_identity_immutable\n BEFORE UPDATE ON learning_path_diary_mission_links\nBEGIN SELECT RAISE(ABORT,'DIARY_LINK_IMMUTABLE'); END;\nCREATE TRIGGER path_diary_link_no_delete\n BEFORE DELETE ON learning_path_diary_mission_links\nBEGIN SELECT RAISE(ABORT,'DIARY_LINK_DELETE_DENIED'); END;\n";
const pap1283MissionName="0160_mission_assignment_center_enrollment_proof.sql";
const pap1283MissionSql="-- PAP-1278 / Epic PAP-1188: Assignment Center eligibility follows durable\n-- administrative affiliation OR currently-effective legitimate Center Enrollment.\n-- Do not infer by Student name, Visit, Mission code, or draft Billing status.\n-- No Staging data backfill or production side effects.\n-- 0160 follows admitted Workforce 0158 and Diary 0159 (PAP-1254).\nDROP TRIGGER IF EXISTS student_mission_authorized_source_insert;\nCREATE TRIGGER student_mission_authorized_source_insert\nBEFORE INSERT ON student_mission_assignments\nBEGIN\n SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_STUDENT_CENTER_MISMATCH')\n WHERE NOT EXISTS (\n  SELECT 1 FROM student_center_affiliations a\n  WHERE a.student_profile_id=NEW.student_profile_id AND a.center_id=NEW.center_id\n ) AND NOT EXISTS (\n  SELECT 1 FROM subscriptions sb\n  JOIN enrollments en ON en.subscription_id=sb.id\n  JOIN running_classes rc ON rc.id=en.running_class_id\n  WHERE sb.student_profile_id=NEW.student_profile_id\n    AND rc.center_id=NEW.center_id AND rc.status='ACTIVE'\n    AND en.ended_at IS NULL\n    AND en.effective_from_local_date<=date('now','+7 hours')\n    AND (en.effective_until_exclusive_local_date IS NULL\n      OR en.effective_until_exclusive_local_date>date('now','+7 hours'))\n );\n SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_MISSION_INACTIVE')\n WHERE NOT EXISTS(SELECT 1 FROM learning_missions m\n  WHERE m.id=NEW.mission_id AND m.status='ACTIVE');\n SELECT RAISE(ABORT,'MISSION_ASSIGNMENT_SNAPSHOT_MISMATCH')\n WHERE NOT EXISTS(SELECT 1 FROM learning_missions m\n  WHERE m.id=NEW.mission_id AND m.code=NEW.mission_code_snapshot);\nEND;\n";
const pap1283DiarySha="37059550df7fe87bc752e55d40b0ffb04186650ed14e95bef3e22adebdb98efb";
const pap1283MissionSha="55577223d746fb1d24a6587e6637c8678a6abf583f4e5888ba51e5374ce313db";
const pap1283DiarySources={...hoTemplateSources,[pap1283DiaryName]:pap1283DiarySql};
const pap1283MissionSources={...pap1283DiarySources,[pap1283MissionName]:pap1283MissionSql};
const pap1283AppliedLedger=Object.keys(pap1283DiarySources);
test("PAP-1283 pins 0160 exact bytes and actual Diary predecessor source",()=>{
  assert.equal(createHash("sha256").update(pap1283MissionSql).digest("hex"),pap1283MissionSha);
  assert.equal(createHash("sha256").update(pap1283DiarySql).digest("hex"),pap1283DiarySha);
  for(const [name,sql] of [[pap1283MissionName,pap1283MissionSql],[pap1283DiaryName,pap1283DiarySql]]){
    try { assert.equal(readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8"),sql); }
    catch(err) { if(err?.code!=="ENOENT") throw err; }
  }
});
test("PAP-1283 admits ONLY exact 0160 after ACTUAL applied 0159 ledger",()=>{
  const receipt=run(pap1283MissionSources,pap1283AppliedLedger);
  assert.deepEqual(receipt.pending,[pap1283MissionName]);
  assert.equal(receipt.result,"PASS");
});
test("PAP-1283 rejects 0160 while Diary 0159 is merely pending",()=>{
  assert.throws(()=>run(pap1283MissionSources,Object.keys(hoTemplateSources)),/requires explicit migration admission/);
});
test("PAP-1283 rejects 0160 if predecessor ledger lacks canonical 0159",()=>{
  const wrong={...hoTemplateSources,"0159_renamed.sql":"CREATE TABLE staging_fixture(id TEXT PRIMARY KEY);",[pap1283MissionName]:pap1283MissionSql};
  assert.throws(()=>run(wrong,Object.keys(wrong).slice(0,-1)),/requires explicit migration admission/);
});
test("PAP-1283 rejects comment-only 0160 SQL drift",()=>{
  assert.throws(()=>run({...pap1283DiarySources,[pap1283MissionName]:pap1283MissionSql+"\n-- unauthorized change"},pap1283AppliedLedger),/requires explicit migration admission/);
});
test("PAP-1283 rejects 0160 renamed with identical SQL",()=>{
  const wrong={...pap1283DiarySources,"0160_renamed.sql":pap1283MissionSql};
  assert.throws(()=>run(wrong,pap1283AppliedLedger),/requires explicit migration admission/);
});
test("PAP-1283 denies unrelated next DROP TRIGGER after exact 0160",()=>{
  const next={...pap1283MissionSources,"0161_unrelated.sql":"DROP TRIGGER IF EXISTS workforce_shift_assignment_cancel_only;"};
  assert.throws(()=>run(next,pap1283AppliedLedger),/requires explicit migration admission/);
});
test("PAP-1283 after-mode requires true 0160 applied receipt",()=>{
  assert.throws(()=>run(pap1283MissionSources,pap1283AppliedLedger,"after"),/not all migrations applied/);
  assert.equal(run(pap1283MissionSources,[...pap1283AppliedLedger,pap1283MissionName],"after").result,"PASS");
});

// PAP-1286 / Epic PAP-650: reserved 0161 Pinoria TV fallback observation
// migration cannot skip source-owned Diary 0159 or Mission 0160.
const pap1286Name="0161_pinoria_tv_fallback_observations.sql";
const pap1286Sql="-- PAP-1251: preserve all v1 observations while admitting truthful version-2\n-- fallback with revision zero only. No phantom published config or renderer ACK.\n-- New table is built and copied before the original is replaced.\nCREATE TABLE pinoria_tv_runtime_observations_v2 (\n  session_id TEXT PRIMARY KEY NOT NULL REFERENCES display_runtime_sessions(id) ON DELETE RESTRICT,\n  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,\n  display_id TEXT NOT NULL REFERENCES display_definitions(id) ON DELETE RESTRICT,\n  device_id TEXT NOT NULL REFERENCES display_devices(id) ON DELETE RESTRICT,\n  build_digest TEXT NOT NULL CHECK (length(build_digest)=64 AND build_digest NOT GLOB '*[^0-9a-f]*'),\n  config_source TEXT NOT NULL CHECK (config_source IN ('PUBLISHED','FALLBACK')),\n  applied_config_revision INTEGER NOT NULL CHECK (\n    (config_source='PUBLISHED' AND applied_config_revision>0)\n    OR (config_source='FALLBACK' AND applied_config_revision=0)\n  ),\n  asset_status TEXT NOT NULL CHECK (asset_status IN ('READY','DEGRADED','UNKNOWN')),\n  received_at TEXT NOT NULL\n);\nINSERT INTO pinoria_tv_runtime_observations_v2\n  (session_id,center_id,display_id,device_id,build_digest,config_source,applied_config_revision,asset_status,received_at)\nSELECT session_id,center_id,display_id,device_id,build_digest,'PUBLISHED',applied_config_revision,asset_status,received_at\nFROM pinoria_tv_runtime_observations;\nDROP TABLE pinoria_tv_runtime_observations;\nALTER TABLE pinoria_tv_runtime_observations_v2 RENAME TO pinoria_tv_runtime_observations;\nCREATE INDEX idx_pinoria_tv_runtime_observations_center_fresh\n  ON pinoria_tv_runtime_observations(center_id,received_at DESC);\nCREATE TRIGGER pinoria_tv_runtime_observation_identity_immutable\nBEFORE UPDATE OF session_id,center_id,display_id,device_id ON pinoria_tv_runtime_observations\nBEGIN SELECT RAISE(ABORT,'PINORIA_TV_OBSERVATION_IDENTITY_IMMUTABLE'); END;\n";
const pap1286Sha="86c9ce78f3d540d5a7983e0d2b3ab5be7f402a5c4b23c8651cbc68643cf5f2d9";
const pap1286Sources={...pap1283MissionSources,[pap1286Name]:pap1286Sql};
const pap1286AppliedLedger=Object.keys(pap1283MissionSources);
test("PAP-1286 pins exact 0161 SQL bytes and refuses source drift",()=>{
  assert.equal(createHash("sha256").update(pap1286Sql).digest("hex"),pap1286Sha);
  try{assert.equal(readFileSync(new URL("../migrations/"+pap1286Name,import.meta.url),"utf8"),pap1286Sql)}
  catch(err){if(err?.code!=="ENOENT")throw err}
});
test("PAP-1286 admits only exact 0161 after actual applied Diary 0159 and Mission 0160",()=>{
  const receipt=run(pap1286Sources,pap1286AppliedLedger);
  assert.deepEqual(receipt.pending,[pap1286Name]);
  assert.equal(receipt.ledgerHead,pap1283MissionName);
  assert.equal(receipt.result,"PASS");
});
test("PAP-1286 rejects 0161 when Mission 0160 remains pending",()=>{
  assert.throws(()=>run(pap1286Sources,pap1283AppliedLedger),/requires explicit migration admission/);
});
test("PAP-1286 rejects 0161 after missing or renamed 0160",()=>{
  const wrong={...pap1283DiarySources,"0160_renamed.sql":pap1283MissionSql,[pap1286Name]:pap1286Sql};
  assert.throws(()=>run(wrong,Object.keys(wrong).slice(0,-1)),/requires explicit migration admission/);
});
test("PAP-1286 rejects changed comments, truncated SQL, and renamed 0161",()=>{
  for(const text of [pap1286Sql+"\n-- drift",pap1286Sql.slice(0,-20)]){
    assert.throws(()=>run({...pap1283MissionSources,[pap1286Name]:text},pap1286AppliedLedger),/requires explicit migration admission/);
  }
  assert.throws(()=>run({...pap1283MissionSources,"0161_renamed.sql":pap1286Sql},pap1286AppliedLedger),/requires explicit migration admission/);
});
test("PAP-1286 denies unrelated 0162 destructive successor",()=>{
  const next={...pap1286Sources,"0162_rogue.sql":"DROP TRIGGER workforce_shift_assignment_no_delete;"};
  assert.throws(()=>run(next,pap1286AppliedLedger),/requires explicit migration admission/);
});
test("PAP-1286 after mode requires actual 0161 applied receipt",()=>{
  assert.throws(()=>run(pap1286Sources,pap1286AppliedLedger,"after"),/not all migrations applied/);
  assert.equal(run(pap1286Sources,[...pap1286AppliedLedger,pap1286Name],"after").result,"PASS");
});

// PAP-1326 exact 0162 admission only after ACTUAL applied 0161, never general SQL.
const pap1326Name="0162_pinoria_self_item_ownership.sql";
const pap1326Sql=readFileSync(new URL("../migrations/"+pap1326Name,import.meta.url),"utf8");
const pap1326Sha="e9aaf4533614aeaa2a73fa776fb4c4bda9ccb25601df722164002927435b31d0";
const pap1326Sources={...pap1286Sources,[pap1326Name]:pap1326Sql};
const pap1326Applied=Object.keys(pap1286Sources);
test("PAP-1326 exact 0162 source bytes match scoped approval",()=>{
  assert.equal(createHash("sha256").update(pap1326Sql).digest("hex"),pap1326Sha);
});
test("PAP-1326 only admits exact 0162 after actually applied 0161",()=>{
  const receipt=run(pap1326Sources,pap1326Applied);
  assert.equal(receipt.ledgerHead,pap1286Name);
  assert.deepEqual(receipt.pending,[pap1326Name]);
  assert.equal(receipt.result,"PASS");
});
test("PAP-1326 0162 wrong predecessor ledger fails closed",()=>{
  assert.throws(()=>run(pap1326Sources,pap1286AppliedLedger),/requires explicit migration admission/);
  const renamed={...pap1283MissionSources,"0161_renamed.sql":pap1286Sql,[pap1326Name]:pap1326Sql};
  assert.throws(()=>run(renamed,Object.keys(renamed).slice(0,-1)),/requires explicit migration admission/);
});
test("PAP-1326 changed bytes, truncated SQL, renamed 0162 all denied",()=>{
  for(const altered of [pap1326Sql+"\n-- malicious comment",pap1326Sql.slice(0,-50)]){
    assert.throws(()=>run({...pap1286Sources,[pap1326Name]:altered},pap1326Applied),/requires explicit migration admission/);
  }
  assert.throws(()=>run({...pap1286Sources,"0162_renamed.sql":pap1326Sql},pap1326Applied),/requires explicit migration admission/);
});
test("PAP-1326 rejects unrelated 0163 successor even after exact 0162",()=>{
  const sources={...pap1326Sources,"0163_rogue.sql":"PRAGMA foreign_keys=OFF; DROP TABLE student_profiles;"};
  assert.throws(()=>run(sources,[...pap1326Applied,pap1326Name]),/requires explicit migration admission/);
});
test("PAP-1326 after mode cannot claim 0162 before ledger receipt",()=>{
  assert.throws(()=>run(pap1326Sources,pap1326Applied,"after"),/not all migrations applied/);
  assert.equal(run(pap1326Sources,[...pap1326Applied,pap1326Name],"after").result,"PASS");
});

// PAP-1330: a separate 0162 Pinoria Self predecessor must be in the actual
// Staging ledger; Open Studio 0163 may never piggyback on a reserved ordinal.
const osEvidenceName="0163_open_studio_walkin_e_pass_evidence.sql";
const osEvidenceSql=readFileSync(new URL("../migrations/"+osEvidenceName,import.meta.url),"utf8");
const osPredecessor="0162_pinoria_self_item_ownership.sql";
const osSources={...files,[osPredecessor]:"CREATE TABLE pinoria_self_test(id TEXT PRIMARY KEY);",[osEvidenceName]:osEvidenceSql};
const osApplied=[...Object.keys(files),osPredecessor];
test("PAP-1330 admits exact 0163 Open Studio evidence only after applied Self 0162",()=>{
 assert.deepEqual(run(osSources,osApplied).pending,[osEvidenceName]);
 assert.equal(run(osSources,[...osApplied,osEvidenceName],"after").result,"PASS");
});
test("PAP-1330 denies byte-drift, renamed migration or unapplied Self 0162",()=>{
 assert.throws(()=>run({...osSources,[osEvidenceName]:osEvidenceSql+"\n-- drift"},osApplied),/requires explicit migration admission/);
 const renamed={...files,[osPredecessor]:osSources[osPredecessor],"0163_renamed.sql":osEvidenceSql};
 assert.throws(()=>run(renamed,osApplied),/requires explicit migration admission/);
 assert.throws(()=>run(osSources,Object.keys(files)),/requires explicit migration admission/);
});


// PAP-1354 â€” exact real-clone-rehearsed 0164 admission ONLY following 0163.
const selfLoadout0164 = "0164_pinoria_self_item_loadout.sql";
const selfLoadout0164Sql = readFileSync(new URL("../migrations/" + selfLoadout0164, import.meta.url), "utf8");
const selfLoadout0163Prior = {"0163_open_studio_walkin_e_pass_evidence.sql": "CREATE TABLE predecessor_0163(id TEXT);"};
test("PAP-1354 admits only exact 0164 after actual Staging 0163 ledger", () => {
  const result=run({...selfLoadout0163Prior,[selfLoadout0164]:selfLoadout0164Sql},Object.keys(selfLoadout0163Prior));
  assert.equal(result.result,"PASS");
  assert.deepEqual(result.pending,[selfLoadout0164]);
});
test("PAP-1354 denies even one-character drift of 0164 migration", () => {
  assert.throws(()=>run({...selfLoadout0163Prior,[selfLoadout0164]:selfLoadout0164Sql+"\n-- unsigned"},Object.keys(selfLoadout0163Prior)),/requires explicit migration admission/);
});
test("PAP-1354 rejects 0164 without 0163 actually in ledger", () => {
  const old={"0162_pinoria_self_item_ownership.sql":"CREATE TABLE predecessor_0162(id TEXT);"};
  assert.throws(()=>run({...old,[selfLoadout0164]:selfLoadout0164Sql},Object.keys(old)),/requires explicit migration admission/);
});
test("PAP-1354 exact 0164 admission never authorizes a second destructive migration", () => {
  const next={...selfLoadout0163Prior,[selfLoadout0164]:selfLoadout0164Sql,"0165_rogue.sql":"DROP TABLE pinoria_selfs;"};
  assert.throws(()=>run(next,Object.keys(selfLoadout0163Prior)),/requires explicit migration admission/);
});


// PAP-1235 / PAP-1396: scoped real-Staging-clone-rehearsed 0165 structural admission.
const shiftTemplate0165Name = "0165_workforce_global_shift_templates.sql";
const shiftTemplate0165Sql = readFileSync(new URL("../migrations/" + shiftTemplate0165Name, import.meta.url), "utf8");
const shiftTemplate0165Sha = "c117830af6c8eda403cd4c274529df8c7e9fd4fc6c845b565c6b761d3a65a85c";
const shiftTemplate0164Prior = {"0164_pinoria_self_item_loadout.sql": "CREATE TABLE predecessor_0164(id TEXT);"};
test("PAP-1396 exact-byte 0165 migration matches real Staging rehearsal", () => {
  assert.equal(createHash("sha256").update(shiftTemplate0165Sql).digest("hex"), shiftTemplate0165Sha);
});
test("PAP-1396 admits exact 0165 only following actual 0164 Staging ledger", () => {
  const before = run({...shiftTemplate0164Prior, [shiftTemplate0165Name]: shiftTemplate0165Sql}, Object.keys(shiftTemplate0164Prior));
  assert.equal(before.result, "PASS");
  assert.deepEqual(before.pending, [shiftTemplate0165Name]);
  assert.equal(run({...shiftTemplate0164Prior, [shiftTemplate0165Name]: shiftTemplate0165Sql}, [...Object.keys(shiftTemplate0164Prior), shiftTemplate0165Name], "after").result, "PASS");
});
test("PAP-1396 denies changed 0165 SQL or a renamed migration", () => {
  assert.throws(() => run({...shiftTemplate0164Prior, [shiftTemplate0165Name]: shiftTemplate0165Sql + "\n-- unsigned"}, Object.keys(shiftTemplate0164Prior)), /requires explicit migration admission/);
  assert.throws(() => run({...shiftTemplate0164Prior, "0165_renamed.sql": shiftTemplate0165Sql}, Object.keys(shiftTemplate0164Prior)), /requires explicit migration admission/);
});
test("PAP-1396 refuses 0165 without exact preceding 0164 ledger", () => {
  const files = {"0163_open_studio_walkin_e_pass_evidence.sql": "CREATE TABLE predecessor_0163(id TEXT);", [shiftTemplate0165Name]: shiftTemplate0165Sql};
  assert.throws(() => run(files, ["0163_open_studio_walkin_e_pass_evidence.sql"]), /requires explicit migration admission/);
});

// PAP-1477 / PAP-1362 / PLT-BILL-HO â€” exact Bills 0166/0167 admission.
const bill0165 = "0165_workforce_global_shift_templates.sql";
const bill0166 = "0166_bill_draft_workspace.sql";
const bill0167 = "0167_bill_draft_issue_price_authority.sql";
const bill0166Sql = readFileSync(new URL("../migrations/" + bill0166, import.meta.url), "utf8");
const bill0167Sql = readFileSync(new URL("../migrations/" + bill0167, import.meta.url), "utf8");
const billPrior = {[bill0165]: "CREATE TABLE predecessor(id TEXT);"};
const billSources = {...billPrior, [bill0166]: bill0166Sql, [bill0167]: bill0167Sql};

test("PAP-1477 pins Bills 0166 and 0167 to exact SQL SHA-256", () => {
  assert.equal(createHash("sha256").update(bill0166Sql).digest("hex"), "ae994eb7b77b2750bfcc2fa8b2044e4b9a27511bb6bdc35f9f9c3632b1feaff2");
  assert.equal(createHash("sha256").update(bill0167Sql).digest("hex"), "1ff6eedd6afb76ed0e9e296c46de2140207d649441560a36a4f62a25808fd80c");
});
test("PAP-1477 admits only exact 0166 then 0167 after real 0165 ledger", () => {
  const before = run(billSources, [bill0165]);
  assert.equal(before.result, "PASS");
  assert.deepEqual(before.pending, [bill0166, bill0167]);
  assert.throws(() => run(billSources, [bill0165], "after"), /not all migrations applied/);
  assert.equal(run(billSources, [bill0165, bill0166, bill0167], "after").result, "PASS");
});
test("PAP-1477 permits 0167 recovery only when 0166 is already applied", () => {
  assert.deepEqual(run(billSources, [bill0165, bill0166]).pending, [bill0167]);
  assert.equal(run(billSources, [bill0165, bill0166, bill0167], "after").result, "PASS");
});
test("PAP-1477 rejects tampered and truncated SQL for either migration", () => {
  for (const altered of [bill0166Sql + " --tamper", bill0166Sql.slice(0, -20)]) {
    assert.throws(() => run({...billSources, [bill0166]: altered}, [bill0165]), /requires exact Bills/);
  }
  for (const altered of [bill0167Sql + " --tamper", bill0167Sql.slice(0, -20)]) {
    assert.throws(() => run({...billSources, [bill0167]: altered}, [bill0165]), /requires exact Bills/);
    assert.throws(() => run({...billSources, [bill0167]: altered}, [bill0165, bill0166]), /requires exact Bills/);
  }
});
test("PAP-1477 denies missing predecessor, renamed successor and non-prefix ledger", () => {
  const wrong = {"0164_pinoria_self_item_loadout.sql": "CREATE TABLE prior(id TEXT);"};
  assert.throws(() => run({...wrong, [bill0166]: bill0166Sql, [bill0167]: bill0167Sql}, Object.keys(wrong)), /requires exact Bills/);
  assert.throws(() => run({[bill0165]: billPrior[bill0165], [bill0167]: bill0167Sql}, [bill0165]), /requires exact Bills/);
  assert.throws(() => run({...billPrior, [bill0166]: bill0166Sql, "0167_renamed.sql": bill0167Sql}, [bill0165]), /requires exact Bills/);
  assert.throws(() => run(billSources, [bill0165, bill0167]), /non-prefix ledger divergence/);
});
test("PAP-1477 does not admit an unrelated destructive migration after Bills pair", () => {
  const rogue = {...billSources, "0168_rogue.sql": "PRAGMA foreign_keys=OFF; DROP TABLE access_users;"};
  assert.throws(() => run(rogue, [bill0165]), /requires explicit migration admission/);
  assert.throws(() => run(rogue, [bill0165, bill0166, bill0167]), /requires explicit migration admission/);
});

// PAP-1499 / Epic PAP-1097 PNR-WARD â€” greenfield Staging MIG-0169.
// Fail closed by exact SQL bytes, actual ledger 0168, and no general PRAGMA
// or trigger exception. The one-file admission is not a live D1 write.
const pinoria0168Name = "0168_workforce_staff_center_registration.sql";
const pinoria0169Name = "0169_pinoria_self_active_set_overlay.sql";
const pinoria0169Sql = readFileSync(new URL("../migrations/" + pinoria0169Name, import.meta.url), "utf8");
const pinoria0169Sha = "434810f549e6993a9adcabd18e2f4f6dca638d930f0f860ee866527e24a6d025";
const pinoria0169Before = {[pinoria0168Name]: "CREATE TABLE predecessor_0168(id TEXT);"};
const pinoria0169Sources = {...pinoria0169Before, [pinoria0169Name]: pinoria0169Sql};

test("PAP-1499 pins unchanged 0169 SQL to its reviewed SHA256", () => {
  assert.equal(createHash("sha256").update(pinoria0169Sql).digest("hex"), pinoria0169Sha);
});
test("PAP-1499 only admits exact MIG-0169 after actually applied 0168", () => {
  const result = run(pinoria0169Sources, [pinoria0168Name]);
  assert.equal(result.result, "PASS");
  assert.equal(result.ledgerHead, pinoria0168Name);
  assert.deepEqual(result.pending, [pinoria0169Name]);
  assert.throws(() => run(pinoria0169Sources, [pinoria0168Name], "after"), /not all migrations applied/);
  assert.equal(run(pinoria0169Sources, [pinoria0168Name, pinoria0169Name], "after").result, "PASS");
});
test("PAP-1499 denies modified, truncated or FK-disabled 0169 SQL", () => {
  for (const altered of [
    pinoria0169Sql + "\n-- unauthorized drift",
    pinoria0169Sql.slice(0, -40),
    pinoria0169Sql.replace("PRAGMA foreign_keys = ON", "PRAGMA foreign_keys = OFF")
  ]) {
    assert.throws(() => run({...pinoria0169Before, [pinoria0169Name]: altered}, [pinoria0168Name]), /requires explicit migration admission/);
  }
});
test("PAP-1499 denies wrong predecessor, renamed file and non-prefix ledger", () => {
  const wrong = {"0167_bill_draft_issue_price_authority.sql": "CREATE TABLE predecessor_0167(id TEXT);"};
  assert.throws(() => run({...wrong, [pinoria0169Name]: pinoria0169Sql}, Object.keys(wrong)), /requires explicit migration admission/);
  assert.throws(() => run({...pinoria0169Before, "0169_renamed.sql": pinoria0169Sql}, [pinoria0168Name]), /requires explicit migration admission/);
  assert.throws(() => run(pinoria0169Sources, [pinoria0169Name]), /non-prefix ledger divergence/);
});
test("PAP-1499 rejects unrelated destructive successor even with admitted 0169", () => {
  const rogue = {...pinoria0169Sources, "0170_rogue.sql": "PRAGMA foreign_keys = OFF; DROP TABLE student_profiles;"};
  assert.throws(() => run(rogue, [pinoria0168Name]), /requires explicit migration admission/);
  assert.throws(() => run(rogue, [pinoria0168Name, pinoria0169Name]), /requires explicit migration admission/);
});

// PAP-1521 / Epic PAP-1491 SPEC-UNLOCK: reviewed unchanged V2 Catalog 0170.
// Greenfield Staging admission must pin exact bytes and actual applied 0169.
const specialty0170Name = "0170_specialty_unlock_v2_catalog.sql";
const specialty0170Sql = readFileSync(new URL("../migrations/" + specialty0170Name, import.meta.url), "utf8");
const specialty0170Sha = "f8f7179229d2f4e3831d98ab3f4cfac506dfeccd50c148981a025a4e374bda9e";
const specialty0170Before = {[pinoria0169Name]: "CREATE TABLE predecessor_0169(id TEXT);"};
const specialty0170Sources = {...specialty0170Before, [specialty0170Name]: specialty0170Sql};

test("PAP-1521 verifies unchanged 0170 SQL hash and admits it only after actual 0169 ledger", () => {
  assert.equal(createHash("sha256").update(specialty0170Sql).digest("hex"), specialty0170Sha);
  const receipt=run(specialty0170Sources, [pinoria0169Name]);
  assert.equal(receipt.result,"PASS");
  assert.deepEqual(receipt.pending,[specialty0170Name]);
  assert.throws(()=>run(specialty0170Sources,[pinoria0169Name],"after"),/not all migrations applied/);
  assert.equal(run(specialty0170Sources,[pinoria0169Name,specialty0170Name],"after").result,"PASS");
});

test("PAP-1521 denies any changed, truncated or FK-disabled 0170 SQL", () => {
  for(const altered of [
    specialty0170Sql+"\n-- unsigned byte drift",
    specialty0170Sql.slice(0,-50),
    specialty0170Sql.replace("PRAGMA foreign_keys = ON","PRAGMA foreign_keys = OFF")
  ]) assert.throws(()=>run({...specialty0170Before,[specialty0170Name]:altered},[pinoria0169Name]),/requires explicit migration admission/);
});

test("PAP-1521 denies 0170 without actual 0169 predecessor, or under a renamed filename", () => {
  const wrong={"0168_workforce_staff_center_registration.sql":"CREATE TABLE predecessor_0168(id TEXT);"};
  assert.throws(()=>run({...wrong,[specialty0170Name]:specialty0170Sql},Object.keys(wrong)),/requires explicit migration admission/);
  assert.throws(()=>run({...specialty0170Before,"0170_renamed.sql":specialty0170Sql},[pinoria0169Name]),/requires explicit migration admission/);
  assert.throws(()=>run(specialty0170Sources,[specialty0170Name]),/non-prefix ledger divergence/);
});

test("PAP-1521 keeps arbitrary structural/destructive successor fail-closed", () => {
  const rogue={...specialty0170Sources,"0171_rogue.sql":"PRAGMA foreign_keys = OFF; DROP TABLE student_profiles;"};
  assert.throws(()=>run(rogue,[pinoria0169Name]),/requires explicit migration admission/);
  assert.throws(()=>run(rogue,[pinoria0169Name,specialty0170Name]),/requires explicit migration admission/);
});

// PAP-1660 / PAP-1662: MIG-0171 exact-byte nickname admission; no generic PRAGMA bypass.
const selfNicknameName = "0171_pinoria_self_nickname.sql";
const selfNicknameSql = readFileSync(new URL("../migrations/"+selfNicknameName, import.meta.url), "utf8");
const selfNicknamePrior = {...files,"0170_specialty_unlock_v2_catalog.sql":"CREATE TABLE predecessor(id TEXT);"};
const selfNicknameLedger = Object.keys(selfNicknamePrior);
test("PAP-1660 admits exact 0171 only after actual 0170 predecessor",()=>{
  const v=run({...selfNicknamePrior,[selfNicknameName]:selfNicknameSql},selfNicknameLedger);
  assert.equal(v.result,"PASS");
  assert.deepEqual(v.pending,[selfNicknameName]);
});
test("PAP-1660 rejects any 0171 SQL byte drift",()=>{
  assert.throws(()=>run({...selfNicknamePrior,[selfNicknameName]:selfNicknameSql+"\n-- drift"},selfNicknameLedger),/requires explicit migration admission/);
});
test("PAP-1660 rejects 0171 against incorrect predecessor head",()=>{
  const wrong={...files,"0169_pinoria_self_active_set_overlay.sql":"CREATE TABLE predecessor(id TEXT);"};
  assert.throws(()=>run({...wrong,[selfNicknameName]:selfNicknameSql},Object.keys(wrong)),/requires explicit migration admission/);
});
test("PAP-1660 rejects renamed migration even with identical bytes",()=>{
  assert.throws(()=>run({...selfNicknamePrior,"0171_renamed.sql":selfNicknameSql},selfNicknameLedger),/requires explicit migration admission/);
});
test("PAP-1660 after-mode requires applied 0171, not just safe pending",()=>{
  const sources={...selfNicknamePrior,[selfNicknameName]:selfNicknameSql};
  assert.throws(()=>run(sources,selfNicknameLedger,"after"),/not all migrations applied/);
  assert.equal(run(sources,Object.keys(sources),"after").result,"PASS");
});

// PAP-1719 / PAP-1676 MISSION-ASSIGNMENT â€” exact MIG-0172 release admission.
const mission0172Name="0172_student_mission_completion_events.sql";
const mission0172Sql=readFileSync(new URL("../migrations/"+mission0172Name,import.meta.url),"utf8");
const mission0172Sha="7b60fec579c6547c0753b4a86295e48aa06deb1eb10cdcddb3870f8a92e53317";
const mission0171Prior={...files,[selfNicknameName]:"CREATE TABLE predecessor_0171(id TEXT);"};
const mission0171Ledger=Object.keys(mission0171Prior);
const mission0172Sources={...mission0171Prior,[mission0172Name]:mission0172Sql};

test("PAP-1719 pins actual MIG-0172 SQL to immutable reviewed SHA256",()=>{
  assert.equal(createHash("sha256").update(mission0172Sql).digest("hex"),mission0172Sha);
});
test("PAP-1719 admits only MIG-0172 after actual applied 0171 Staging ledger",()=>{
  const receipt=run(mission0172Sources,mission0171Ledger);
  assert.equal(receipt.result,"PASS");
  assert.deepEqual(receipt.pending,[mission0172Name]);
  assert.equal(receipt.ledgerHead,selfNicknameName);
  assert.equal(receipt.sourceHead,mission0172Name);
  assert.throws(()=>run(mission0172Sources,mission0171Ledger,"after"),/not all migrations applied/);
  assert.equal(run(mission0172Sources,[...mission0171Ledger,mission0172Name],"after").result,"PASS");
});
test("PAP-1719 denies changed, truncated or trigger-stripped MIG-0172 SQL",()=>{
  const tampered=[
    mission0172Sql+"\n-- unsigned drift",
    mission0172Sql.slice(0,-50),
    mission0172Sql.replace("CREATE TRIGGER","CREATE TEMP TRIGGER"),
  ];
  for(const contents of tampered){
    assert.notEqual(contents,mission0172Sql);
    assert.throws(()=>run({...mission0171Prior,[mission0172Name]:contents},mission0171Ledger),
      /requires explicit migration admission/);
  }
});
test("PAP-1719 denies MIG-0172 without applied 0171 or under renamed filename",()=>{
  const older={...files,"0170_specialty_unlock_v2_catalog.sql":"CREATE TABLE predecessor_0170(id TEXT);"};
  assert.throws(()=>run({...older,[mission0172Name]:mission0172Sql},Object.keys(older)),
    /requires explicit migration admission/);
  assert.throws(()=>run({...mission0171Prior,"0172_renamed.sql":mission0172Sql},mission0171Ledger),
    /requires explicit migration admission/);
  assert.throws(()=>run(mission0172Sources,[mission0172Name]),/non-prefix ledger divergence/);
});
test("PAP-1719 does not allow an arbitrary destructive successor to MIG-0172",()=>{
  const sources={...mission0172Sources,"0173_rogue.sql":"DROP TABLE student_profiles;"};
  assert.throws(()=>run(sources,[...mission0171Ledger,mission0172Name]),
    /requires explicit migration admission/);
});


/** PAP-1702 / Epic PAP-1665 PLT-ATTR â€” explicit exact-byte 0174 Staging admission.
 * Greenfield-only rehearsal per PAP-1053, no production/staging D1 write here.
 */
const attr0173Name="0173_parent_center_affiliations.sql";
const attr0174Name="0174_attribute_engine_v1.sql";
const attr0174Sql=readFileSync(new URL("../migrations/"+attr0174Name,import.meta.url),"utf8");
const attr0174Sha="005be76072d83f89cf0f58c6709978cd626f5b1aa67e5a407a7c4e283bd672b7";
const attr0173Prefix={[attr0173Name]:"CREATE TABLE predecessor_0173(id TEXT);"};
const attr0174Source={...attr0173Prefix,[attr0174Name]:attr0174Sql};
test("PAP-1702 pins immutable exact SQL SHA256 and admits ONLY after actually applied 0173",()=>{
  assert.equal(createHash("sha256").update(attr0174Sql).digest("hex"),attr0174Sha);
  const receipt=run(attr0174Source,[attr0173Name]);
  assert.equal(receipt.result,"PASS");
  assert.equal(receipt.ledgerHead,attr0173Name);
  assert.deepEqual(receipt.pending,[attr0174Name]);
  assert.throws(()=>run(attr0174Source,[attr0173Name],"after"),/not all migrations applied/);
  assert.equal(run(attr0174Source,[attr0173Name,attr0174Name],"after").result,"PASS");
});
test("PAP-1702 denies byte drift, trigger deletion and additive-only downgrade of 0174",()=>{
  const tampered=[
    attr0174Sql+"\n-- unsigned byte drift",
    attr0174Sql.slice(0,-80),
    attr0174Sql.replace("CREATE TRIGGER","CREATE TEMP TRIGGER"),
    "CREATE TABLE attribute_definitions(id TEXT PRIMARY KEY);"
  ];
  for(const contents of tampered) {
    assert.notEqual(contents,attr0174Sql);
    assert.throws(()=>run({...attr0173Prefix,[attr0174Name]:contents},[attr0173Name]),
      /requires exact PLT-ATTR 0174 admission/);
  }
});
test("PAP-1702 0174 wrong predecessor, renamed file and diverged ledger stay fail-closed",()=>{
  const wrong={"0172_student_mission_completion_events.sql":"CREATE TABLE predecessor_0172(id TEXT);"};
  assert.throws(()=>run({...wrong,[attr0174Name]:attr0174Sql},Object.keys(wrong)),
    /requires exact PLT-ATTR 0174 admission/);
  assert.throws(()=>run({...attr0173Prefix,"0174_renamed.sql":attr0174Sql},[attr0173Name]),
    /requires explicit migration admission/);
  assert.throws(()=>run(attr0174Source,[attr0174Name]),/non-prefix ledger divergence/);
});
test("PAP-1702 0174 admits neither arbitrary next structural migration nor destructive SQL",()=>{
  const rogue={...attr0174Source,"0175_rogue.sql":"DROP TABLE student_profiles;"};
  assert.throws(()=>run(rogue,[attr0173Name]),/requires explicit migration admission/);
  assert.throws(()=>run(rogue,[attr0173Name,attr0174Name]),/requires explicit migration admission/);
});


/** PAP-1744 / Epic PAP-1676 MISSION-ASSIGNMENT: exact 0174+0175 Staging bundle.
 * The official D1 ledger is 0173, and both structural migrations are already
 * in protected Core main. No staging D1 write or generic guard weakening.
 */
const workforce0175Name="0175_workforce_session_free_teacher_responsibility.sql";
const workforce0175Sql=readFileSync(new URL("../migrations/"+workforce0175Name,import.meta.url),"utf8");
const workforce0175Sha="b3a269291f8bb3a41bab02ff5342dbdbaa31be4f0b5eba25d12e41a3a294d4e1";
const workforce0175Sources={...attr0174Source,[workforce0175Name]:workforce0175Sql};

test("PAP-1744 pins original 0175 SQL bytes and admits only exact 0174â†’0175 pair after real 0173",()=>{
  assert.equal(createHash("sha256").update(workforce0175Sql).digest("hex"),workforce0175Sha);
  const result=run(workforce0175Sources,[attr0173Name]);
  assert.equal(result.result,"PASS");
  assert.equal(result.ledgerHead,attr0173Name);
  assert.deepEqual(result.pending,[attr0174Name,workforce0175Name]);
  assert.throws(()=>run(workforce0175Sources,[attr0173Name],"after"),/not all migrations applied/);
  assert.throws(()=>run(workforce0175Sources,[attr0173Name,attr0174Name],"after"),/not all migrations applied/);
  assert.equal(run(workforce0175Sources,[attr0173Name,attr0174Name,workforce0175Name],"after").result,"PASS");
});

test("PAP-1744 permits 0175-only recovery exactly when 0174 is ACTUALLY applied",()=>{
  const result=run(workforce0175Sources,[attr0173Name,attr0174Name]);
  assert.equal(result.result,"PASS");
  assert.deepEqual(result.pending,[workforce0175Name]);
  assert.equal(result.ledgerHead,attr0174Name);
});

test("PAP-1744 fails closed on 0175 drift, removed triggers, missing body or additive-only downgrade",()=>{
  const cases=[
    workforce0175Sql+"\n-- unauthorized drift",
    workforce0175Sql.slice(0,-45),
    workforce0175Sql.replace("DROP TRIGGER","DROP VIEW"),
    workforce0175Sql.replace("CREATE TRIGGER","CREATE TEMP TRIGGER"),
    "CREATE TABLE only_fake_0175(id TEXT PRIMARY KEY);"
  ];
  for (const changed of cases) {
    assert.notEqual(changed,workforce0175Sql);
    const candidate={...attr0174Source,[workforce0175Name]:changed};
    assert.throws(()=>run(candidate,[attr0173Name]),/requires exact Workforce 0174\/0175 pair\/recovery admission/);
    assert.throws(()=>run(candidate,[attr0173Name,attr0174Name]),/requires exact Workforce 0174\/0175 pair\/recovery admission/);
  }
});

test("PAP-1744 refuses a tampered 0174 predecessor and requires its own pinned guard",()=>{
  for (const changed of [attr0174Sql+"\n-- drift", "CREATE TABLE fake_attribute_defs(id TEXT);"]) {
    assert.throws(()=>run({...attr0173Prefix,[attr0174Name]:changed,[workforce0175Name]:workforce0175Sql},
      [attr0173Name]),/requires exact PLT-ATTR 0174 admission/);
  }
});

test("PAP-1744 denies absent/renamed 0174 or 0175, wrong predecessor and ledger drift",()=>{
  assert.throws(()=>run({...attr0173Prefix,[workforce0175Name]:workforce0175Sql},[attr0173Name]),
    /requires exact Workforce 0174\/0175 pair\/recovery admission/);
  assert.throws(()=>run({...attr0174Source,"0175_renamed.sql":workforce0175Sql},[attr0173Name]),
    /requires explicit migration admission/);
  assert.throws(()=>run({...attr0173Prefix,"0174_renamed.sql":attr0174Sql,[workforce0175Name]:workforce0175Sql},
    [attr0173Name]),/requires explicit migration admission/);
  assert.throws(()=>run(workforce0175Sources,[attr0174Name]),/non-prefix ledger divergence/);
  const wrong={"0172_student_mission_completion_events.sql":"CREATE TABLE predecessor_0172(id TEXT);",
    [attr0174Name]:attr0174Sql,[workforce0175Name]:workforce0175Sql};
  assert.throws(()=>run(wrong,["0172_student_mission_completion_events.sql"]),
    /requires exact PLT-ATTR 0174 admission/);
});

test("PAP-1744 denies arbitrary 0176 structural/destructive migration after admitted 0174/0175",()=>{
  for(const sql of ["DROP TABLE access_users;","PRAGMA foreign_keys = OFF;","CREATE TRIGGER unauthorized BEFORE INSERT ON access_users BEGIN SELECT RAISE(ABORT,'X'); END;"]) {
    const rogue={...workforce0175Sources,"0176_rogue.sql":sql};
    assert.throws(()=>run(rogue,[attr0173Name]),/requires explicit migration admission/);
    assert.throws(()=>run(rogue,[attr0173Name,attr0174Name,workforce0175Name]),/requires explicit migration admission/);
  }
});


/** PAP-1804 / PAP-1350 / PAP-1100; consumer PAP-1491 SPEC-UNLOCK.
 * Pin only immutable MIG-0176 after actual Staging ledger 0175. No remote D1 write.
 */
const subscription0176Name="0176_subscription_center_owner.sql";
const subscription0176Sql=readFileSync(new URL("../migrations/"+subscription0176Name,import.meta.url),"utf8");
const subscription0176Sha="39fbb635c901272d8ae4ce2ba7cdab5c84c7035a1d70bac6560d74feff74883d";
const subscription0175Ledger=[attr0173Name,attr0174Name,workforce0175Name];
const subscription0176Sources={...workforce0175Sources,[subscription0176Name]:subscription0176Sql};

test("PAP-1804 exact 0176 hash and ACTUALLY applied 0175 predecessor permit before-only",()=>{
  assert.equal(createHash("sha256").update(subscription0176Sql).digest("hex"),subscription0176Sha);
  const receipt=run(subscription0176Sources,subscription0175Ledger);
  assert.equal(receipt.result,"PASS");
  assert.deepEqual(receipt.pending,[subscription0176Name]);
  assert.equal(receipt.ledgerHead,workforce0175Name);
  assert.equal(receipt.sourceHead,subscription0176Name);
  assert.throws(()=>run(subscription0176Sources,subscription0175Ledger,"after"),/not all migrations applied/);
  assert.equal(run(subscription0176Sources,[...subscription0175Ledger,subscription0176Name],"after").result,"PASS");
});

test("PAP-1804 rejects ANY changed, stripped, forged or additive-only downgrade of 0176",()=>{
  const invalid=[
    subscription0176Sql+"\n-- unauthorized drift",
    subscription0176Sql.slice(0,-90),
    subscription0176Sql.replace("CREATE TRIGGER","CREATE TEMP TRIGGER"),
    subscription0176Sql.replace("PRAGMA foreign_keys = ON","PRAGMA foreign_keys = OFF"),
    "CREATE TABLE only_fake_0176(id TEXT PRIMARY KEY);",
  ];
  for(const sql of invalid){
    assert.notEqual(sql,subscription0176Sql);
    assert.throws(()=>run({...workforce0175Sources,[subscription0176Name]:sql},subscription0175Ledger),
      /requires exact PAP-1350 0176 admission/);
  }
});

test("PAP-1804 refuses 0176 without verified 0175, even when 0174 or 0175 pending",()=>{
  const no0175={...attr0174Source,[subscription0176Name]:subscription0176Sql};
  assert.throws(()=>run(no0175,[attr0173Name,attr0174Name]),/requires exact PAP-1350 0176 admission/);
  assert.throws(()=>run(subscription0176Sources,[attr0173Name]),/requires exact PAP-1350 0176 admission/);
  const renamed={...workforce0175Sources,"0176_center_owner_renamed.sql":subscription0176Sql};
  assert.throws(()=>run(renamed,subscription0175Ledger),/requires explicit migration admission/);
  assert.throws(()=>run(subscription0176Sources,[subscription0176Name]),/non-prefix ledger divergence/);
});

test("PAP-1804 admission does not admit arbitrary 0177 structural/destructive SQL",()=>{
  const payloads=[
    "DROP TABLE subscriptions;",
    "PRAGMA foreign_keys = OFF;",
    "CREATE TRIGGER malicious BEFORE UPDATE ON subscriptions BEGIN SELECT RAISE(ABORT,'x'); END;",
  ];
  for(const sql of payloads){
    const sources={...subscription0176Sources,"0177_rogue.sql":sql};
    assert.throws(()=>run(sources,subscription0175Ledger),/requires explicit migration admission/);
    assert.throws(()=>run(sources,[...subscription0175Ledger,subscription0176Name]),/requires explicit migration admission/);
  }
});


/** PAP-1522 / PAP-1518+1519 / Epic PAP-1491 SPEC-UNLOCK:
 * Only exact MIG-0177 after actually applied 0176 on Staging.
 */
const grant0177Name="0177_subscription_specialty_grant_completion.sql";
const grant0177Sql=readFileSync(new URL("../migrations/"+grant0177Name,import.meta.url),"utf8");
const grant0177Sha="b9a0953f4e9e61d1f005c22e4dd349eee95668fa1b31ff24899144e70f04fb6a";
const grant0176Ledger=[...subscription0175Ledger,subscription0176Name];
const grant0177Sources={...subscription0176Sources,[grant0177Name]:grant0177Sql};

test("PAP-1522 pins exact MIG-0177 SHA and admits only after applied 0176",()=>{
  assert.equal(createHash("sha256").update(grant0177Sql).digest("hex"),grant0177Sha);
  const result=run(grant0177Sources,grant0176Ledger);
  assert.equal(result.result,"PASS");
  assert.equal(result.ledgerHead,subscription0176Name);
  assert.equal(result.sourceHead,grant0177Name);
  assert.deepEqual(result.pending,[grant0177Name]);
  assert.throws(()=>run(grant0177Sources,grant0176Ledger,"after"),/not all migrations applied/);
  assert.equal(run(grant0177Sources,[...grant0176Ledger,grant0177Name],"after").result,"PASS");
});
test("PAP-1522 denies changed, truncated, triggerless or additive-only forged 0177",()=>{
  for(const bad of [
    grant0177Sql+"\n-- unauthorized drift",
    grant0177Sql.slice(0,-20),
    grant0177Sql.replace("CREATE TRIGGER","CREATE TEMP TRIGGER"),
    grant0177Sql.replace("PRAGMA foreign_keys = ON","PRAGMA foreign_keys = OFF"),
    "CREATE TABLE unsafe_grants(id TEXT PRIMARY KEY);",
  ]) {
    assert.notEqual(bad,grant0177Sql);
    assert.throws(()=>run({...subscription0176Sources,[grant0177Name]:bad},grant0176Ledger),
      /requires exact PAP-1522 0177 admission/);
  }
});
test("PAP-1522 denies absent/renamed 0176 and wrong applied D1 head",()=>{
  assert.throws(()=>run(grant0177Sources,subscription0175Ledger),
    /requires exact PAP-1522 0177 admission/);
  const without0176={...workforce0175Sources,[grant0177Name]:grant0177Sql};
  assert.throws(()=>run(without0176,subscription0175Ledger),
    /requires exact PAP-1522 0177 admission/);
  const renamed={...subscription0176Sources,"0177_specialty_grant_renamed.sql":grant0177Sql};
  assert.throws(()=>run(renamed,grant0176Ledger),
    /requires explicit migration admission/);
  assert.throws(()=>run(grant0177Sources,[grant0177Name]),/non-prefix ledger divergence/);
});
test("PAP-1522 never admits arbitrary destructive 0178 successor",()=>{
  for(const bad of [
    "DROP TABLE access_users;",
    "PRAGMA foreign_keys = OFF;",
    "CREATE TRIGGER malicious BEFORE INSERT ON subscriptions BEGIN SELECT RAISE(ABORT,'x'); END;",
  ]) {
    const source={...grant0177Sources,"0178_rogue.sql":bad};
    assert.throws(()=>run(source,grant0176Ledger),/requires explicit migration admission/);
    assert.throws(()=>run(source,[...grant0176Ledger,grant0177Name]),/requires explicit migration admission/);
  }
});

/** PAP-1815 / PAP-1751 / Epic PAP-650 PNR-TV â€” exact MIG-0178 schema admission. */
const tv0178Name="0178_pinoria_tv_logical_visibility.sql";
const tv0178Sql=readFileSync(new URL("../migrations/"+tv0178Name,import.meta.url),"utf8");
const tv0178Sha="7e80fd43da27ada8801a624bbce0fa02cd861245a115d75ba935f4092444a19e";
const tv0177Ledger=[...grant0176Ledger,grant0177Name];
const tv0178Sources={...grant0177Sources,[tv0178Name]:tv0178Sql};
test("PAP-1815 pins MIG-0178 exact SQL after actually applied MIG-0177",()=>{
  assert.equal(createHash("sha256").update(tv0178Sql).digest("hex"),tv0178Sha);
  const r=run(tv0178Sources,tv0177Ledger);
  assert.equal(r.result,"PASS");
  assert.equal(r.ledgerHead,grant0177Name);
  assert.equal(r.sourceHead,tv0178Name);
  assert.deepEqual(r.pending,[tv0178Name]);
  assert.throws(()=>run(tv0178Sources,tv0177Ledger,"after"),/not all migrations applied/);
  assert.equal(run(tv0178Sources,[...tv0177Ledger,tv0178Name],"after").result,"PASS");
});
test("PAP-1815 denies tampered, truncated, triggerless and forged additive-only MIG-0178",()=>{
  for(const bad of [
    tv0178Sql+"\n-- drift",
    tv0178Sql.slice(0,-23),
    tv0178Sql.replace("CREATE TRIGGER","CREATE TEMP TRIGGER"),
    tv0178Sql.replace("PRAGMA foreign_keys = ON","PRAGMA foreign_keys = OFF"),
    "CREATE TABLE fake_tv(id TEXT PRIMARY KEY);",
  ]) {
    assert.notEqual(bad,tv0178Sql);
    assert.throws(()=>run({...grant0177Sources,[tv0178Name]:bad},tv0177Ledger),/requires exact PAP-1815 0178 admission/);
  }
});
test("PAP-1815 denies 0178 when 0177 predecessor is absent, renamed or unapplied",()=>{
  assert.throws(()=>run(tv0178Sources,grant0176Ledger),/requires exact PAP-1815 0178 admission/);
  const absent={...subscription0176Sources,[tv0178Name]:tv0178Sql};
  assert.throws(()=>run(absent,grant0176Ledger),/requires exact PAP-1815 0178 admission/);
  const renamed={...grant0177Sources,"0178_tv_visibility_renamed.sql":tv0178Sql};
  assert.throws(()=>run(renamed,tv0177Ledger),/requires explicit migration admission/);
  assert.throws(()=>run(tv0178Sources,[tv0178Name]),/non-prefix ledger divergence/);
});
test("PAP-1815 does not admit any arbitrary destructive 0179 successor",()=>{
  for(const bad of ["DROP TABLE access_users;","PRAGMA foreign_keys=OFF;","CREATE TRIGGER rogue BEFORE INSERT ON subscriptions BEGIN SELECT RAISE(ABORT,'x'); END;"]){
    const sources={...tv0178Sources,"0179_rogue.sql":bad};
    assert.throws(()=>run(sources,[...tv0177Ledger,tv0178Name]),/requires explicit migration admission/);
  }
});

const ready0180Name="0180_workforce_reception_ready_receipts.sql";
const ready0179Name="0179_student_profile_gender.sql";
const ready0180Sql=readFileSync(new URL("../migrations/"+ready0180Name,import.meta.url),"utf8");
const ready0179Sql=readFileSync(new URL("../migrations/"+ready0179Name,import.meta.url),"utf8");
const ready0179Ledger=[...tv0177Ledger,tv0178Name,ready0179Name];
const ready0180Sources={...tv0178Sources,[ready0179Name]:ready0179Sql,[ready0180Name]:ready0180Sql};
test("PAP-1982 exact MIG-0180 and applied exact MIG-0179 predecessor",()=>{
  assert.equal(createHash("sha256").update(ready0180Sql).digest("hex"),"513a3989c228dbccb444785fadf4459547f8749acd3a0521488e858797b13a6a");
  assert.deepEqual(run(ready0180Sources,ready0179Ledger).pending,[ready0180Name]);
  assert.equal(run(ready0180Sources,[...ready0179Ledger,ready0180Name],"after").result,"PASS");
  assert.throws(()=>run(ready0180Sources,ready0179Ledger.slice(0,-1)),/requires exact PAP-1982 0180 admission/);
  assert.throws(()=>run({...ready0180Sources,[ready0179Name]:ready0179Sql+" -- drift"},ready0179Ledger),/requires exact PAP-1982 0180 admission/);
  for(const bad of [ready0180Sql+" -- drift","CREATE TABLE fake_ready(id TEXT PRIMARY KEY);"])
    assert.throws(()=>run({...ready0180Sources,[ready0180Name]:bad},ready0179Ledger),/requires exact PAP-1982 0180 admission/);
  const renamed={...tv0178Sources,[ready0179Name]:ready0179Sql,"0180_rogue.sql":ready0180Sql};
  assert.throws(()=>run(renamed,ready0179Ledger),/requires explicit migration admission/);
});

const starter0181Name="0181_pinoria_starter_personal_slots.sql";
const starter0181Sql=readFileSync(new URL("../migrations/"+starter0181Name,import.meta.url),"utf8");
const starter0180Ledger=[...ready0179Ledger,ready0180Name];
const starter0181Sources={...ready0180Sources,[starter0181Name]:starter0181Sql};
test("PAP-1989 exact MIG-0181 personal-slot forward guard after applied 0180",()=>{
  assert.equal(createHash("sha256").update(starter0181Sql).digest("hex"),"f4ae692cfaeaf303d7af9ceec6d1a32dbb2d9eac7c35274fb2bce3fe946d3235");
  assert.deepEqual(run(starter0181Sources,starter0180Ledger).pending,[starter0181Name]);
  assert.equal(run(starter0181Sources,[...starter0180Ledger,starter0181Name],"after").result,"PASS");
  assert.throws(()=>run(starter0181Sources,starter0180Ledger.slice(0,-1)),/requires exact PAP-1989 0181 admission/);
  assert.throws(()=>run({...starter0181Sources,[ready0180Name]:ready0180Sql+" -- drift"},starter0180Ledger),/requires exact PAP-1989 0181 admission/);
  for(const bad of [starter0181Sql+" -- drift","DROP TRIGGER pinoria_self_active_set_update_guard;"])
    assert.throws(()=>run({...starter0181Sources,[starter0181Name]:bad},starter0180Ledger),/requires exact PAP-1989 0181 admission/);
  assert.throws(()=>run({...ready0180Sources,"0181_rogue.sql":starter0181Sql},starter0180Ledger),/requires explicit migration admission/);
});

const payroll0182Name="0182_payroll_period_cancellations.sql";
const payroll0182Sql=readFileSync(new URL("../migrations/"+payroll0182Name,import.meta.url),"utf8");
const payroll0181Ledger=[...starter0180Ledger,starter0181Name];
const payroll0182Sources={...starter0181Sources,[payroll0182Name]:payroll0182Sql};
test("PAP-1990 exact MIG-0182 cancellation receipt after verified applied 0181",()=>{
 assert.equal(createHash("sha256").update(payroll0182Sql).digest("hex"),"31cc1144fa5470cc042560c1703fdd4f9a3210df90ba30a322eee11c444836b7");
 assert.deepEqual(run(payroll0182Sources,payroll0181Ledger).pending,[payroll0182Name]);
 assert.equal(run(payroll0182Sources,[...payroll0181Ledger,payroll0182Name],"after").result,"PASS");
 assert.throws(()=>run(payroll0182Sources,payroll0181Ledger.slice(0,-1)),/requires exact PAP-1990 0182 admission/);
 assert.throws(()=>run({...payroll0182Sources,[starter0181Name]:starter0181Sql+" -- drift"},payroll0181Ledger),/requires exact PAP-1990 0182 admission/);
 for(const bad of [payroll0182Sql+" -- drift","DROP TRIGGER payroll_period_insert_no_overlap;","CREATE TABLE harmless(id TEXT);"])
  assert.throws(()=>run({...payroll0182Sources,[payroll0182Name]:bad},payroll0181Ledger),/requires exact PAP-1990 0182 admission/);
 assert.throws(()=>run({...starter0181Sources,"0182_rogue.sql":payroll0182Sql},payroll0181Ledger),/requires explicit migration admission/);
});

const evidence0183Name="0183_delivery_opening_evidence.sql";
const evidence0183Sql=readFileSync(new URL("../migrations/"+evidence0183Name,import.meta.url),"utf8");
const evidence0182Ledger=[...payroll0181Ledger,payroll0182Name];
const evidence0183Sources={...payroll0182Sources,[evidence0183Name]:evidence0183Sql};
test("PAP-1994 exact MIG-0183 immutable Opening Evidence only after applied 0182",()=>{
 assert.equal(createHash("sha256").update(evidence0183Sql).digest("hex"),"e5c348b34309f331a5528fea5ab50c14483b29fe9f4135c7f31df0397525dc09");
 assert.deepEqual(run(evidence0183Sources,evidence0182Ledger).pending,[evidence0183Name]);
 assert.equal(run(evidence0183Sources,[...evidence0182Ledger,evidence0183Name],"after").result,"PASS");
 assert.throws(()=>run(evidence0183Sources,evidence0182Ledger.slice(0,-1)),/requires exact PAP-1994 0183 admission/);
 assert.throws(()=>run({...evidence0183Sources,[payroll0182Name]:payroll0182Sql+" -- drift"},evidence0182Ledger),/requires exact PAP-1994 0183 admission/);
 for(const bad of [evidence0183Sql+" -- drift","DROP TRIGGER delivery_class_opening_immutable_update;","CREATE TABLE harmless(id TEXT);"])
  assert.throws(()=>run({...evidence0183Sources,[evidence0183Name]:bad},evidence0182Ledger),/requires exact PAP-1994 0183 admission/);
 assert.throws(()=>run({...payroll0182Sources,"0183_rogue.sql":evidence0183Sql},evidence0182Ledger),/requires explicit migration admission/);
});

const registration0184Name="0184_staff_registration_selected_center.sql";
const registration0184Sql=readFileSync(new URL("../migrations/"+registration0184Name,import.meta.url),"utf8");
const registration0183Ledger=[...evidence0182Ledger,evidence0183Name];
const registration0184Sources={...evidence0183Sources,[registration0184Name]:registration0184Sql};
test("PAP-2007 exact MIG-0184 immutable registration Center only after applied 0183",()=>{
 assert.equal(createHash("sha256").update(registration0184Sql).digest("hex"),"f7aa8988bcefad8cf360be7273d9cbe6fb288360f6d2c27ad3bfa39c914d614b");
 assert.deepEqual(run(registration0184Sources,registration0183Ledger).pending,[registration0184Name]);
 assert.equal(run(registration0184Sources,[...registration0183Ledger,registration0184Name],"after").result,"PASS");
 assert.throws(()=>run(registration0184Sources,registration0183Ledger.slice(0,-1)),/requires exact PAP-2007 0184 admission/);
 assert.throws(()=>run({...registration0184Sources,[evidence0183Name]:evidence0183Sql+" -- drift"},registration0183Ledger),/requires exact PAP-2007 0184 admission/);
 for(const bad of [registration0184Sql+" -- drift","DROP TRIGGER staff_registration_center_immutable;","CREATE TABLE harmless(id TEXT);"])
  assert.throws(()=>run({...registration0184Sources,[registration0184Name]:bad},registration0183Ledger),/requires exact PAP-2007 0184 admission/);
 assert.throws(()=>run({...evidence0183Sources,"0184_rogue.sql":registration0184Sql},registration0183Ledger),/requires explicit migration admission/);
});

const starter0185Name="0185_founder_manager_operational_policy.sql";
const starter0185Sql=readFileSync(new URL("../migrations/"+starter0185Name,import.meta.url),"utf8");
const starter0186Name="0186_pinoria_starter_claim_guard_depth.sql";
const starter0186Sql=readFileSync(new URL("../migrations/"+starter0186Name,import.meta.url),"utf8");
const starter0185Ledger=[...registration0183Ledger,registration0184Name,starter0185Name];
const starter0186Sources={...registration0184Sources,[starter0185Name]:starter0185Sql,[starter0186Name]:starter0186Sql};
test("PAP-2022 exact MIG-0186 Starter claim guard only after actual 0185",()=>{
 assert.equal(createHash("sha256").update(starter0186Sql).digest("hex"),"d65a9bc2e980254a4bc472891524e5203220ea45f09c9f06813be6688fb69921");
 assert.equal(createHash("sha256").update(starter0185Sql).digest("hex"),"e3fb1f9cc5f018d351985936cd916d109fbc13e457cd4a37f22e65a3ade39f74");
 assert.deepEqual(run(starter0186Sources,starter0185Ledger).pending,[starter0186Name]);
 assert.equal(run(starter0186Sources,[...starter0185Ledger,starter0186Name],"after").result,"PASS");
 assert.throws(()=>run(starter0186Sources,starter0185Ledger.slice(0,-1)),/requires exact PAP-2022 0186 admission/);
 assert.throws(()=>run({...starter0186Sources,[starter0185Name]:starter0185Sql+" -- drift"},starter0185Ledger),/requires exact PAP-2022 0186 admission/);
 for(const bad of [starter0186Sql+" -- drift","DROP TRIGGER pinoria_self_starter_claim_guard;","CREATE TABLE harmless(id TEXT);"])
  assert.throws(()=>run({...starter0186Sources,[starter0186Name]:bad},starter0185Ledger),/requires exact PAP-2022 0186 admission/);
 assert.throws(()=>run({...registration0184Sources,[starter0185Name]:starter0185Sql,"0186_rogue.sql":starter0186Sql},starter0185Ledger),/requires explicit migration admission/);
});
test("PAP-2022 exact original claim predicates preserved: only four AND groups change",()=>{
 const original=readFileSync(new URL("../migrations/0169_pinoria_self_active_set_overlay.sql",import.meta.url),"utf8");
 const marker="CREATE TRIGGER pinoria_self_starter_claim_guard";
 const start=original.indexOf(marker);
 assert.ok(start>=0);
 const old=original.slice(start,original.indexOf("END;",start)+4);
 let candidate=starter0186Sql.slice(starter0186Sql.indexOf(marker));
 for(const [from,to] of [
  ["WHERE (sr.id=","WHERE sr.id="],["r.created_at=sr.created_at)","r.created_at=sr.created_at"],
  ["AND (o.status=","AND o.status="],["sr.expected_self_version+1)","sr.expected_self_version+1"],
  ["AND (e.self_id=","AND e.self_id="],["e.created_at=sr.created_at)","e.created_at=sr.created_at"],
  ["AND (a.actor_type=","AND a.actor_type="],["='STARTER_SET')","='STARTER_SET'"]
 ]) {assert.equal(candidate.split(from).length,2);candidate=candidate.replace(from,to);}
 assert.equal(candidate.replace(/\s/g,""),old.replace(/\s/g,""));
});

const payroll0187Name="0187_payroll_pending_settlement_guard.sql";
const payroll0187Sql=readFileSync(new URL("../migrations/"+payroll0187Name,import.meta.url),"utf8");
const payroll0186Ledger=[...starter0185Ledger,starter0186Name];
const payroll0187Sources={...starter0186Sources,[payroll0187Name]:payroll0187Sql};
test("PAP-2075 exact MIG-0187 Payroll guard only after actual exact 0186",()=>{
  assert.equal(createHash("sha256").update(payroll0187Sql).digest("hex"),"e06644794269d6a32b9668cab8253447d7fbaa9395313738492e0611437969d5");
  assert.equal(createHash("sha256").update(starter0186Sql).digest("hex"),"d65a9bc2e980254a4bc472891524e5203220ea45f09c9f06813be6688fb69921");
  assert.deepEqual(run(payroll0187Sources,payroll0186Ledger).pending,[payroll0187Name]);
  assert.equal(run(payroll0187Sources,[...payroll0186Ledger,payroll0187Name],"after").result,"PASS");
  assert.throws(()=>run(payroll0187Sources,payroll0186Ledger,"after"),/not all migrations applied/);
  assert.throws(()=>run(payroll0187Sources,starter0185Ledger),/requires exact PAP-2075 0187 admission/);
  assert.throws(()=>run({...payroll0187Sources,[starter0186Name]:starter0186Sql+" -- drift"},payroll0186Ledger),/requires exact PAP-2075 0187 admission/);
  for(const bad of [payroll0187Sql+" -- drift","DROP TRIGGER payroll_settlement_pending_extra_guard;","CREATE TABLE harmless(id TEXT);"])
    assert.throws(()=>run({...payroll0187Sources,[payroll0187Name]:bad},payroll0186Ledger),/requires exact PAP-2075 0187 admission/);
  assert.throws(()=>run({...starter0186Sources,"0187_rogue.sql":payroll0187Sql},payroll0186Ledger),/requires explicit migration admission/);
});

const world0188Name="0188_pinoria_world_create_receipts.sql";
const world0188Sql=readFileSync(new URL("../migrations/"+world0188Name,import.meta.url),"utf8");
const wish0189Name="0189_pinoria_pls_wish_atomic_economy.sql";
const wish0189Sql=readFileSync(new URL("../migrations/"+wish0189Name,import.meta.url),"utf8");
const wish0188Ledger=[...payroll0186Ledger,payroll0187Name,world0188Name];
const wish0189Sources={...payroll0187Sources,[world0188Name]:world0188Sql,[wish0189Name]:wish0189Sql};
test("PAP-2102 exact MIG-0189 atomic Wish only after actual exact 0188",()=>{
  assert.equal(createHash("sha256").update(wish0189Sql).digest("hex"),"1994364eaf9d63f18e2f46e1df8ba6ea02d48c1e6cfa02cec8542066a076f70a");
  assert.equal(createHash("sha256").update(world0188Sql).digest("hex"),"19bb5f81153e2983d2bf2dd435adf9d7db44bbacb1b97292d63a33f4df262be4");
  assert.deepEqual(run(wish0189Sources,wish0188Ledger).pending,[wish0189Name]);
  assert.equal(run(wish0189Sources,[...wish0188Ledger,wish0189Name],"after").result,"PASS");
  assert.throws(()=>run(wish0189Sources,wish0188Ledger,"after"),/not all migrations applied/);
  assert.throws(()=>run(wish0189Sources,wish0188Ledger.slice(0,-1)),/requires exact PAP-2102 0189 admission/);
  assert.throws(()=>run({...wish0189Sources,[world0188Name]:world0188Sql+" -- drift"},wish0188Ledger),/requires exact PAP-2102 0189 admission/);
  for(const bad of [wish0189Sql+" -- drift","DROP TABLE pinoria_self_item_ownership;","CREATE TABLE harmless(id TEXT);"])
    assert.throws(()=>run({...wish0189Sources,[wish0189Name]:bad},wish0188Ledger),/requires exact PAP-2102 0189 admission/);
  const {[wish0189Name]:_removed,...baseline}=wish0189Sources;
  assert.throws(()=>run({...baseline,"0189_rogue.sql":wish0189Sql},wish0188Ledger),/requires explicit migration admission/);
});

test("PAP-2141 exact MIG-0191 private Draft trigger only after exact applied 0190",()=>{
  const n="0191_piner_private_post_drafts.sql",prev="0190_pinoria_item_check_in_eligibility.sql";
  const prevSql=readFileSync(new URL("../migrations/"+prev,import.meta.url),"utf8");
  const sql=readFileSync(new URL("../migrations/"+n,import.meta.url),"utf8");
  assert.equal(createHash("sha256").update(prevSql).digest("hex"),"1c8f4aa5a7414edfd2fce874bfc3550faa79b9cd3a2e5c6e11b6018407948384");
  assert.equal(createHash("sha256").update(sql).digest("hex"),"9d7f9f597a6b807fac9f98d2b4cb2c9b67d3d674e9d696bd30476a69eab53c1d");
  const ledger=[...wish0188Ledger,wish0189Name,prev];
  const sources={...wish0189Sources,[prev]:prevSql,[n]:sql};
  assert.deepEqual(run(sources,ledger).pending,[n]);
  assert.equal(run(sources,[...ledger,n],"after").result,"PASS");
  assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
  assert.throws(()=>run(sources,ledger.slice(0,-1)),/requires exact PAP-2141 0191 admission/);
  assert.throws(()=>run({...sources,[prev]:prevSql+" -- drift"},ledger),/requires exact PAP-2141 0191 admission/);
  for(const changed of [sql+" -- drift","CREATE TABLE harmless(id TEXT);","DROP TABLE piner_post_drafts;"])
    assert.throws(()=>run({...sources,[n]:changed},ledger),/requires exact PAP-2141 0191 admission/);
  const {[n]:_removed,...baseline}=sources;
  assert.throws(()=>run({...baseline,"0191_rogue.sql":sql},ledger),/requires explicit migration admission/);
});

test("PAP-2142 exact MIG-0192 GIF layer preservation and scene command receipt only after applied exact 0191",()=>{
 const n="0192_pinoria_world_gif_scene_save.sql",prev="0191_piner_private_post_drafts.sql",prev2="0190_pinoria_item_check_in_eligibility.sql";
 const prevSql=readFileSync(new URL("../migrations/"+prev,import.meta.url),"utf8"),prev2Sql=readFileSync(new URL("../migrations/"+prev2,import.meta.url),"utf8"),sql=readFileSync(new URL("../migrations/"+n,import.meta.url),"utf8");
 assert.equal(createHash("sha256").update(prevSql).digest("hex"),"9d7f9f597a6b807fac9f98d2b4cb2c9b67d3d674e9d696bd30476a69eab53c1d");
 assert.equal(createHash("sha256").update(sql).digest("hex"),"da9987ed9323e5c13ce17e7bde21006a1fa9dafbbe24469f1fee8613ce8f4811");
 const ledger=[...wish0188Ledger,wish0189Name,prev2,prev],sources={...wish0189Sources,[prev2]:prev2Sql,[prev]:prevSql,[n]:sql};
 assert.deepEqual(run(sources,ledger).pending,[n]);
 assert.equal(run(sources,[...ledger,n],"after").result,"PASS");
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),/requires exact PAP-2142 0192 admission/);
 assert.throws(()=>run({...sources,[prev]:prevSql+" -- drift"},ledger),/requires exact PAP-2142 0192 admission/);
 for(const changed of [sql+" -- drift","CREATE TABLE harmless(id TEXT);","DROP TABLE pinoria_world_scenes;"])assert.throws(()=>run({...sources,[n]:changed},ledger),/requires exact PAP-2142 0192 admission/);
 const {[n]:_removed,...baseline}=sources;
 assert.throws(()=>run({...baseline,"0192_rogue.sql":sql},ledger),/requires explicit migration admission/);
});

test("PAP-2157 exact MIG-0193 Guest profile and receipts after applied exact 0192",()=>{
 const n="0193_mytime_guest_profiles.sql",prev="0192_pinoria_world_gif_scene_save.sql",p1="0191_piner_private_post_drafts.sql",p0="0190_pinoria_item_check_in_eligibility.sql";
 const read=name=>readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
 const sql=read(n),prevSql=read(prev),ledger=[...wish0188Ledger,wish0189Name,p0,p1,prev],sources={...wish0189Sources,[p0]:read(p0),[p1]:read(p1),[prev]:prevSql,[n]:sql};
 assert.equal(createHash("sha256").update(sql).digest("hex"),"463b2191eeac63ee0b4a0544b0631e85da711c4ed9c257a2e5ed48e7cf990647");
 assert.deepEqual(run(sources,ledger).pending,[n]);
 assert.equal(run(sources,[...ledger,n],"after").result,"PASS");
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),/requires exact PAP-2157 0193 admission|requires exact PAP-2142 0192 admission/);
 assert.throws(()=>run({...sources,[prev]:prevSql+" -- drift"},ledger),/requires exact PAP-2157 0193 admission/);
 for(const changed of [sql+" -- drift","CREATE TABLE harmless(id TEXT);","DROP TABLE persons;"])assert.throws(()=>run({...sources,[n]:changed},ledger),/requires exact PAP-2157 0193 admission/);
 const {[n]:_removed,...baseline}=sources;
 assert.throws(()=>run({...baseline,"0193_rogue.sql":sql},ledger),/requires explicit migration admission/);
});

test("PAP-2169 exact MIG-0194 Workshop event after applied exact 0193",()=>{
 const n="0194_mytime_workshop_events.sql",prev="0193_mytime_guest_profiles.sql",p2="0192_pinoria_world_gif_scene_save.sql",p1="0191_piner_private_post_drafts.sql",p0="0190_pinoria_item_check_in_eligibility.sql";
 const read=name=>readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
 const sql=read(n),prevSql=read(prev),ledger=[...wish0188Ledger,wish0189Name,p0,p1,p2,prev],sources={...wish0189Sources,[p0]:read(p0),[p1]:read(p1),[p2]:read(p2),[prev]:prevSql,[n]:sql};
 assert.equal(createHash("sha256").update(sql).digest("hex"),"c05292d768f2bb3c8566c70da497782b7936868170918765fdbe2e9b009a07d3");
 assert.deepEqual(run(sources,ledger).pending,[n]);
 assert.equal(run(sources,[...ledger,n],"after").result,"PASS");
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),/requires exact PAP-2169 0194 admission|requires exact PAP-2157 0193 admission/);
 assert.throws(()=>run({...sources,[prev]:prevSql+" -- drift"},ledger),/requires exact PAP-2169 0194 admission/);
 for(const changed of [sql+" -- drift","CREATE TABLE harmless(id TEXT);","DROP TABLE persons;"])assert.throws(()=>run({...sources,[n]:changed},ledger),/requires exact PAP-2169 0194 admission/);
 const {[n]:_removed,...baseline}=sources;
 assert.throws(()=>run({...baseline,"0194_rogue.sql":sql},ledger),/requires explicit migration admission/);
});

test("PAP-2173 exact MIG-0195 Post private attachments after applied exact 0194",()=>{
 const n="0195_piner_post_private_attachments.sql",prev="0194_mytime_workshop_events.sql",p3="0193_mytime_guest_profiles.sql",p2="0192_pinoria_world_gif_scene_save.sql",p1="0191_piner_private_post_drafts.sql",p0="0190_pinoria_item_check_in_eligibility.sql";
 const read=name=>readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
 const sql=read(n),prevSql=read(prev),ledger=[...wish0188Ledger,wish0189Name,p0,p1,p2,p3,prev],sources={...wish0189Sources,[p0]:read(p0),[p1]:read(p1),[p2]:read(p2),[p3]:read(p3),[prev]:prevSql,[n]:sql};
 assert.equal(createHash("sha256").update(sql).digest("hex"),"2c9d5a2cf2e602e3de52608a85156bde2326cd741fe6667b950969e5f7ca0731");
 assert.deepEqual(run(sources,ledger).pending,[n]);
 assert.equal(run(sources,[...ledger,n],"after").result,"PASS");
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),/requires exact PAP-2173 0195 admission|requires exact PAP-2169 0194 admission/);
 assert.throws(()=>run({...sources,[prev]:prevSql+" -- drift"},ledger),/requires exact PAP-2173 0195 admission/);
 for(const changed of [sql+" -- drift","CREATE TABLE harmless(id TEXT);","DROP TABLE persons;"])assert.throws(()=>run({...sources,[n]:changed},ledger),/requires exact PAP-2173 0195 admission/);
 const {[n]:_removed,...baseline}=sources;
 assert.throws(()=>run({...baseline,"0195_rogue.sql":sql},ledger),/requires explicit migration admission/);
});

test("PAP-2210 exact MIG-0197 immutable Parent Person relationship after exact 0196",()=>{
 const n="0197_person_parent_user_link.sql",prev="0196_mytime_guest_intake.sql",p5="0195_piner_post_private_attachments.sql",p4="0194_mytime_workshop_events.sql",p3="0193_mytime_guest_profiles.sql",p2="0192_pinoria_world_gif_scene_save.sql",p1="0191_piner_private_post_drafts.sql",p0="0190_pinoria_item_check_in_eligibility.sql";
 const read=name=>readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
 const sql=read(n),prevSql=read(prev),ledger=[...wish0188Ledger,wish0189Name,p0,p1,p2,p3,p4,p5,prev],sources={...wish0189Sources,[p0]:read(p0),[p1]:read(p1),[p2]:read(p2),[p3]:read(p3),[p4]:read(p4),[p5]:read(p5),[prev]:prevSql,[n]:sql};
 assert.equal(createHash("sha256").update(sql).digest("hex"),"4718989e8c328881dcd865833bcaed3fee2ec4fc2e0ca5b5b565e01853764d14");
 assert.deepEqual(run(sources,ledger).pending,[n]);
 assert.equal(run(sources,[...ledger,n],"after").result,"PASS");
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),/requires exact PAP-2210 0197 admission|requires exact PAP-2202 0196 admission/);
 assert.throws(()=>run({...sources,[prev]:prevSql+" -- drift"},ledger),/requires exact PAP-2210 0197 admission/);
 for(const changed of [sql+" -- drift","CREATE TABLE harmless(id TEXT);","DROP TABLE persons;"])assert.throws(()=>run({...sources,[n]:changed},ledger),/requires exact PAP-2210 0197 admission/);
 const {[n]:_removed,...baseline}=sources;
 assert.throws(()=>run({...baseline,"0197_rogue.sql":sql},ledger),/requires explicit migration admission/);
});

test("PAP-2202 exact MIG-0196 Guest intake after applied exact 0195",()=>{
 const n="0196_mytime_guest_intake.sql",prev="0195_piner_post_private_attachments.sql",p4="0194_mytime_workshop_events.sql",p3="0193_mytime_guest_profiles.sql",p2="0192_pinoria_world_gif_scene_save.sql",p1="0191_piner_private_post_drafts.sql",p0="0190_pinoria_item_check_in_eligibility.sql";
 const read=name=>readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8");
 const sql=read(n),prevSql=read(prev),ledger=[...wish0188Ledger,wish0189Name,p0,p1,p2,p3,p4,prev],sources={...wish0189Sources,[p0]:read(p0),[p1]:read(p1),[p2]:read(p2),[p3]:read(p3),[p4]:read(p4),[prev]:prevSql,[n]:sql};
 assert.equal(createHash("sha256").update(sql).digest("hex"),"61b4f3a96fb4467716152d53778a990dc084867a8b0d604280c553698a081ee4");
 assert.deepEqual(run(sources,ledger).pending,[n]);
 assert.equal(run(sources,[...ledger,n],"after").result,"PASS");
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),/requires exact PAP-2202 0196 admission|requires exact PAP-2173 0195 admission/);
 assert.throws(()=>run({...sources,[prev]:prevSql+" -- drift"},ledger),/requires exact PAP-2202 0196 admission/);
 for(const changed of [sql+" -- drift","CREATE TABLE harmless(id TEXT);","DROP TABLE persons;"])assert.throws(()=>run({...sources,[n]:changed},ledger),/requires exact PAP-2202 0196 admission/);
 const {[n]:_removed,...baseline}=sources;
 assert.throws(()=>run({...baseline,"0196_rogue.sql":sql},ledger),/requires explicit migration admission/);
});


// PAP-2227: exact-byte Person.mobile admission is limited to the real 0198 -> 0199 transition.
test("PAP-2227 admits exact MIG-0199 Person.mobile only after exact 0198", () => {
  const n = "0199_person_mobile.sql", prev = "0198_student_birth_profile_corrections.sql";
  const p7 = "0197_person_parent_user_link.sql", p6 = "0196_mytime_guest_intake.sql";
  const p5 = "0195_piner_post_private_attachments.sql", p4 = "0194_mytime_workshop_events.sql";
  const p3 = "0193_mytime_guest_profiles.sql", p2 = "0192_pinoria_world_gif_scene_save.sql";
  const p1 = "0191_piner_private_post_drafts.sql", p0 = "0190_pinoria_item_check_in_eligibility.sql";
  const read = name => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");
  const sql = read(n), prevSql = read(prev);
  const ledger = [...wish0188Ledger, wish0189Name, p0, p1, p2, p3, p4, p5, p6, p7, prev];
  const sources = {
    ...wish0189Sources,
    [p0]: read(p0), [p1]: read(p1), [p2]: read(p2), [p3]: read(p3),
    [p4]: read(p4), [p5]: read(p5), [p6]: read(p6), [p7]: read(p7),
    [prev]: prevSql, [n]: sql
  };

  assert.equal(createHash("sha256").update(sql).digest("hex"),
    "a7173340471d4c05a76374ba22e380a04e5e79313a42e5c5ebc03b354be6101c");
  assert.equal(createHash("sha256").update(prevSql).digest("hex"),
    "12f980ff617d4690e41e9e013accc660705fd9778a320daa6bbcf86fb7baabfa");
  assert.deepEqual(run(sources, ledger).pending, [n]);
  assert.equal(run(sources, [...ledger, n], "after").result, "PASS");
  assert.throws(() => run(sources, ledger, "after"), /not all migrations applied/);

  assert.throws(() => run(sources, ledger.slice(0, -1)),
    /requires explicit migration admission/);
  assert.throws(() => run({ ...sources, [n]: sql + "\\n-- drift" }, ledger),
    /requires explicit migration admission/);
  assert.throws(() => run({ ...sources, [n]: "DROP TABLE persons;" }, ledger),
    /requires explicit migration admission/);

  const { [prev]: _removedPrev, ...withoutExactPrev } = sources;
  const wrongName = "0198_wrong_predecessor.sql";
  const wrongSources = { ...withoutExactPrev, [wrongName]: "CREATE TABLE wrong_predecessor(id TEXT PRIMARY KEY);" };
  const wrongLedger = [...ledger.slice(0, -1), wrongName];
  assert.throws(() => run({ ...wrongSources, [n]: sql }, wrongLedger),
    /requires explicit migration admission/);

  const { [n]: _removedMigration, ...withoutExactName } = sources;
  assert.throws(() => run({ ...withoutExactName, "0199_renamed_person_mobile.sql": sql }, ledger),
    /requires explicit migration admission/);
  assert.throws(() => run({ ...sources, "0200_unapproved.sql": "DROP TABLE parent_users;" }, ledger),
    /requires explicit migration admission/);
});


// PAP-2240 · [M2 CORE][EVENT][PAP-2237 keeps]: MIG-0201 is admitted
// only with exact SQL bytes, the real 0200 predecessor and its pinned bytes.
const workshopUsageName = "0201_mytime_workshop_participation_usage.sql";
const workshopUsagePreviousName = "0200_piner_post_person_subject.sql";
const workshopUsageSql = readFileSync(new URL("../migrations/" + workshopUsageName, import.meta.url), "utf8");
const workshopUsagePreviousSql = readFileSync(new URL("../migrations/" + workshopUsagePreviousName, import.meta.url), "utf8");
const workshopUsageBefore = {...files, [workshopUsagePreviousName]: workshopUsagePreviousSql};
const workshopUsageLedger = Object.keys(workshopUsageBefore);

test("PAP-2240 admits exact MIG-0201 only after exact 0200", () => {
  assert.equal(createHash("sha256").update(workshopUsageSql).digest("hex"),
    "804748bc1ccbf399c7eb8c63953ed30e7baf4ac4d23e2e7682173a018ae3386f");
  assert.equal(createHash("sha256").update(workshopUsagePreviousSql).digest("hex"),
    "1bfdd970cedadd30ff1d71dcf42f6710d4a1eb1c9e3a3854e22f04d9ccb82d08");
  const before = run({...workshopUsageBefore, [workshopUsageName]: workshopUsageSql}, workshopUsageLedger);
  assert.deepEqual(before.pending, [workshopUsageName]);
  assert.equal(before.result, "PASS");
  assert.equal(run({...workshopUsageBefore, [workshopUsageName]: workshopUsageSql},
    [...workshopUsageLedger, workshopUsageName], "after").result, "PASS");
  assert.throws(() => run({...workshopUsageBefore, [workshopUsageName]: workshopUsageSql},
    workshopUsageLedger, "after"), /not all migrations applied/);
});

test("PAP-2240 MIG-0201 admission fails closed on drift, wrong predecessor or unrelated DDL", () => {
  assert.throws(() => run({...workshopUsageBefore, [workshopUsageName]: workshopUsageSql + "\\n-- drift"},
    workshopUsageLedger), /requires exact PAP-2240 0201 admission/);

  const changedPrevious = {...workshopUsageBefore,
    [workshopUsagePreviousName]: workshopUsagePreviousSql + "\\n-- drift"};
  assert.throws(() => run({...changedPrevious, [workshopUsageName]: workshopUsageSql},
    workshopUsageLedger), /requires exact PAP-2240 0201 admission/);

  const wrongPredecessor = {
    ...files,
    "0200_wrong_predecessor.sql": "CREATE TABLE prior(id TEXT);",
    [workshopUsageName]: workshopUsageSql,
  };
  assert.throws(() => run(wrongPredecessor, Object.keys(wrongPredecessor).filter(name => name !== workshopUsageName)),
    /requires exact PAP-2240 0201 admission/);

  assert.throws(() => run({...workshopUsageBefore,
    [workshopUsageName]: workshopUsageSql,
    "0202_unapproved.sql": "DROP TABLE access_users;",
  }, workshopUsageLedger), /requires explicit migration admission/);

  const {[workshopUsageName]: _removed, ...withoutExactName} = {
    ...workshopUsageBefore,
    [workshopUsageName]: workshopUsageSql,
  };
  assert.throws(() => run({...withoutExactName, "0201_renamed_workshop_usage.sql": workshopUsageSql},
    workshopUsageLedger), /requires explicit migration admission/);
});


// PAP-2273 · Core migration verification and M3 handoff packet
// PAP-2211 · Person-linked Piner User keeps this shared admission update.
const personDemographicsName = "0202_person_canonical_demographics.sql";
const personDemographicsSql = readFileSync(new URL("../migrations/" + personDemographicsName, import.meta.url), "utf8");
const personDemographicsBefore = {...workshopUsageBefore, [workshopUsageName]: workshopUsageSql};
const personDemographicsLedger = Object.keys(personDemographicsBefore);

test("PAP-2273 admits exact MIG-0202 only after actual 0201", () => {
  assert.equal(createHash("sha256").update(personDemographicsSql).digest("hex"),
    "c2c3a82cd6cf1f7f302f3558e5d50b3dd566b2c364745dec041355eb872b1eab");
  assert.equal(createHash("sha256").update(workshopUsageSql).digest("hex"),
    "804748bc1ccbf399c7eb8c63953ed30e7baf4ac4d23e2e7682173a018ae3386f");

  const sources = {...personDemographicsBefore, [personDemographicsName]: personDemographicsSql};
  const before = run(sources, personDemographicsLedger);
  assert.deepEqual(before.pending, [personDemographicsName]);
  assert.equal(before.result, "PASS");
  assert.equal(run(sources, [...personDemographicsLedger, personDemographicsName], "after").result, "PASS");
  assert.throws(() => run(sources, personDemographicsLedger, "after"), /not all migrations applied/);
});

test("PAP-2273 MIG-0202 admission fails closed on byte drift, predecessor drift, wrong head, or later pending", () => {
  const sources = {...personDemographicsBefore, [personDemographicsName]: personDemographicsSql};
  assert.throws(() => run({...sources, [personDemographicsName]: personDemographicsSql + "\n-- drift"},
    personDemographicsLedger), /requires exact PAP-2273 0202 Person demographics admission/);

  assert.throws(() => run({...sources,
    [workshopUsageName]: workshopUsageSql + "\n-- drift",
  }, personDemographicsLedger), /requires exact PAP-2273 0202 Person demographics admission/);

  const {[workshopUsageName]: _removedPrevious, ...withoutExactPrevious} = personDemographicsBefore;
  const wrongPreviousName = "0201_wrong_workshop_usage.sql";
  const wrongPreviousSources = {
    ...withoutExactPrevious,
    [wrongPreviousName]: workshopUsageSql,
    [personDemographicsName]: personDemographicsSql,
  };
  const wrongPreviousLedger = Object.keys(wrongPreviousSources).filter(name => name !== personDemographicsName);
  assert.throws(() => run(wrongPreviousSources, wrongPreviousLedger),
    /requires exact PAP-2273 0202 Person demographics admission/);

  assert.throws(() => run({...sources,
    "0202_a_safe_additive.sql": "CREATE TABLE safe_migration(id TEXT PRIMARY KEY);",
  }, personDemographicsLedger), /requires exact PAP-2273 0202 Person demographics admission/);

  const {[personDemographicsName]: _removedMigration, ...withoutExactName} = sources;
  assert.throws(() => run({...withoutExactName, "0202_renamed_person_demographics.sql": personDemographicsSql},
    personDemographicsLedger), /requires explicit migration admission/);
});

const staffMembershipName="0203_workforce_staff_center_memberships.sql";
const staffMembershipSql=readFileSync(new URL("../migrations/"+staffMembershipName,import.meta.url),"utf8");
const staffMembershipBefore={...personDemographicsBefore,[personDemographicsName]:personDemographicsSql};
const staffMembershipLedger=Object.keys(staffMembershipBefore);
test("PAP-1537 admits exact membership migration only after 0202",()=>{
  assert.equal(createHash("sha256").update(staffMembershipSql).digest("hex"),"4e3e6271f01857b5fe4c8494766cd54ce95e30b323ea1e38a3231f47cf61c1a3");
  const sources={...staffMembershipBefore,[staffMembershipName]:staffMembershipSql};
  assert.deepEqual(run(sources,staffMembershipLedger).pending,[staffMembershipName]);
  assert.equal(run(sources,[...staffMembershipLedger,staffMembershipName],"after").result,"PASS");
  assert.throws(()=>run(sources,staffMembershipLedger,"after"),/not all migrations applied/);
});
test("PAP-1537 admission rejects byte drift, predecessor drift, wrong predecessor and renamed trigger SQL",()=>{
  const sources={...staffMembershipBefore,[staffMembershipName]:staffMembershipSql};
  const rejected=/requires exact PAP-1537 0203 Staff Center membership admission/;
  assert.throws(()=>run({...sources,[staffMembershipName]:staffMembershipSql+"\n-- drift"},staffMembershipLedger),rejected);
  assert.throws(()=>run({...sources,[staffMembershipName]:"CREATE TABLE fake(id TEXT);"},staffMembershipLedger),rejected);
  assert.throws(()=>run({...sources,[personDemographicsName]:personDemographicsSql+"\n-- drift"},staffMembershipLedger),rejected);
  const {[personDemographicsName]:_prior,...rest}=staffMembershipBefore;
  const wrong={...rest,"0202_wrong.sql":personDemographicsSql};
  assert.throws(()=>run({...wrong,[staffMembershipName]:staffMembershipSql},Object.keys(wrong)),rejected);
  assert.throws(()=>run({...staffMembershipBefore,"0203_renamed.sql":staffMembershipSql},staffMembershipLedger),/requires explicit migration admission/);
});

const manualReceiptName="0204_workforce_manual_staff_creation_receipts.sql";
const manualReceiptSql=readFileSync(new URL("../migrations/"+manualReceiptName,import.meta.url),"utf8");
const manualReceiptBefore={...staffMembershipBefore,[staffMembershipName]:staffMembershipSql};
const manualReceiptLedger=Object.keys(manualReceiptBefore);
test("PAP-2375 admits exact manual Staff receipt only after 0203",()=>{
  const sources={...manualReceiptBefore,[manualReceiptName]:manualReceiptSql};
  assert.equal(createHash("sha256").update(manualReceiptSql).digest("hex"),"7f8b607c1a8cbc54e2d19056c77a101edfb8e6818eae21a6774ce4e4dd12cb93");
  assert.deepEqual(run(sources,manualReceiptLedger).pending,[manualReceiptName]);
  assert.equal(run(sources,[...manualReceiptLedger,manualReceiptName],"after").result,"PASS");
  assert.throws(()=>run(sources,manualReceiptLedger,"after"),/not all migrations applied/);
});
test("PAP-2375 rejects receipt byte drift, predecessor drift, wrong predecessor and renamed trigger SQL",()=>{
  const sources={...manualReceiptBefore,[manualReceiptName]:manualReceiptSql};
  const rejected=/requires exact PAP-2375 0204 manual Staff receipt admission/;
  assert.throws(()=>run({...sources,[manualReceiptName]:manualReceiptSql+"\n-- drift"},manualReceiptLedger),rejected);
  assert.throws(()=>run({...sources,[manualReceiptName]:"CREATE TABLE fake(id TEXT);"},manualReceiptLedger),rejected);
  assert.throws(()=>run({...sources,[staffMembershipName]:staffMembershipSql+"\n-- drift"},manualReceiptLedger),rejected);
  const {[staffMembershipName]:_prior,...rest}=manualReceiptBefore;
  const wrong={...rest,"0203_wrong.sql":staffMembershipSql};
  assert.throws(()=>run({...wrong,[manualReceiptName]:manualReceiptSql},Object.keys(wrong)),rejected);
  assert.throws(()=>run({...manualReceiptBefore,"0204_renamed.sql":manualReceiptSql},manualReceiptLedger),/requires explicit migration admission/);
});

const householdName="0205_lead_household_acquisition.sql";
const householdSql=readFileSync(new URL("../migrations/"+householdName,import.meta.url),"utf8");
const householdBefore={...manualReceiptBefore,[manualReceiptName]:manualReceiptSql};
const householdLedger=Object.keys(householdBefore);
test("PAP-2376 admits exact Lead household schema only after 0204",()=>{
  const sources={...householdBefore,[householdName]:householdSql};
  assert.equal(createHash("sha256").update(householdSql).digest("hex"),"d6d65e0e0915e77adcd63acd97df9387acf6bd0c9d9b2242952f6a02237a9d27");
  assert.deepEqual(run(sources,householdLedger).pending,[householdName]);
  assert.equal(run(sources,[...householdLedger,householdName],"after").result,"PASS");
  assert.throws(()=>run(sources,householdLedger,"after"),/not all migrations applied/);
});
test("PAP-2376 rejects schema drift, predecessor drift, wrong predecessor and renamed SQL",()=>{
  const sources={...householdBefore,[householdName]:householdSql};
  const rejected=/requires exact PAP-2376 0205 Lead household admission/;
  assert.throws(()=>run({...sources,[householdName]:householdSql+"\n-- drift"},householdLedger),rejected);
  assert.throws(()=>run({...sources,[householdName]:"CREATE TABLE fake(id TEXT);"},householdLedger),rejected);
  assert.throws(()=>run({...sources,[manualReceiptName]:manualReceiptSql+"\n-- drift"},householdLedger),rejected);
  const {[manualReceiptName]:_prior,...rest}=householdBefore;
  const wrong={...rest,"0204_wrong.sql":manualReceiptSql};
  assert.throws(()=>run({...wrong,[householdName]:householdSql},Object.keys(wrong)),rejected);
  assert.throws(()=>run({...householdBefore,"0205_renamed.sql":householdSql},householdLedger),/requires explicit migration admission/);
});

const postWorkflowName="0206_piner_post_workflow.sql";
const postWorkflowSql=readFileSync(new URL("../migrations/"+postWorkflowName,import.meta.url),"utf8");
const postWorkflowBefore={...householdBefore,[householdName]:householdSql};
const postWorkflowLedger=Object.keys(postWorkflowBefore);
test("PAP-2384 admits exact Post workflow schema only after 0205",()=>{
  const sources={...postWorkflowBefore,[postWorkflowName]:postWorkflowSql};
  assert.equal(createHash("sha256").update(postWorkflowSql).digest("hex"),"fd05a91d6c07237290f913850e4c57feaa17d655b2e583928cb55e002b6ca56c");
  assert.deepEqual(run(sources,postWorkflowLedger).pending,[postWorkflowName]);
  assert.equal(run(sources,[...postWorkflowLedger,postWorkflowName],"after").result,"PASS");
  assert.throws(()=>run(sources,postWorkflowLedger,"after"),/not all migrations applied/);
});
test("PAP-2384 rejects Post SQL drift, predecessor drift, wrong predecessor and renamed SQL",()=>{
  const sources={...postWorkflowBefore,[postWorkflowName]:postWorkflowSql};
  const rejected=/requires exact PAP-2384 0206 Post workflow admission/;
  assert.throws(()=>run({...sources,[postWorkflowName]:postWorkflowSql+"\n-- drift"},postWorkflowLedger),rejected);
  assert.throws(()=>run({...sources,[postWorkflowName]:"CREATE TABLE fake(id TEXT);"},postWorkflowLedger),rejected);
  assert.throws(()=>run({...sources,[householdName]:householdSql+"\n-- drift"},postWorkflowLedger),rejected);
  const {[householdName]:_prior,...rest}=postWorkflowBefore;
  const wrong={...rest,"0205_wrong.sql":householdSql};
  assert.throws(()=>run({...wrong,[postWorkflowName]:postWorkflowSql},Object.keys(wrong)),rejected);
  assert.throws(()=>run({...postWorkflowBefore,"0206_renamed.sql":postWorkflowSql},postWorkflowLedger),/requires explicit migration admission/);
});
const staffFoundationName="0207_staff_foundation_role.sql";
const staffFoundationSql=readFileSync(new URL("../migrations/"+staffFoundationName,import.meta.url),"utf8");
const staffFoundationBefore={...postWorkflowBefore,[postWorkflowName]:postWorkflowSql};
const staffFoundationLedger=Object.keys(staffFoundationBefore);
test("PAP-2385 exact Staff foundation schema only after 0206; reject drift and rename",()=>{
  const sources={...staffFoundationBefore,[staffFoundationName]:staffFoundationSql};
  assert.deepEqual(run(sources,staffFoundationLedger).pending,[staffFoundationName]);
  assert.equal(run(sources,[...staffFoundationLedger,staffFoundationName],"after").result,"PASS");
  assert.throws(()=>run({...sources,[staffFoundationName]:staffFoundationSql+"\n-- drift"},staffFoundationLedger),/requires exact PAP-2385 0207 Staff foundation admission/);
  assert.throws(()=>run({...sources,[postWorkflowName]:postWorkflowSql+"\n-- drift"},staffFoundationLedger),/requires exact PAP-2385 0207 Staff foundation admission/);
  assert.throws(()=>run({...staffFoundationBefore,"0207_renamed.sql":staffFoundationSql},staffFoundationLedger),/requires explicit migration admission/);
  assert.throws(()=>run(sources,staffFoundationLedger,"after"),/not all migrations applied/);
});

const rcRevisionName="0208_running_class_revisions.sql";
const rcRevisionSql=readFileSync(new URL("../migrations/"+rcRevisionName,import.meta.url),"utf8");
const rcRevisionBefore={...staffFoundationBefore,[staffFoundationName]:staffFoundationSql};
const rcRevisionLedger=Object.keys(rcRevisionBefore);
test("PAP-2225 exact Running Class revision schema only after 0207; reject drift and rename",()=>{
 const sources={...rcRevisionBefore,[rcRevisionName]:rcRevisionSql};
 assert.deepEqual(run(sources,rcRevisionLedger).pending,[rcRevisionName]);
 assert.equal(run(sources,[...rcRevisionLedger,rcRevisionName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[rcRevisionName]:rcRevisionSql+"\n-- drift"},rcRevisionLedger),/requires exact PAP-2225 0208 Running Class revision admission/);
 assert.throws(()=>run({...sources,[staffFoundationName]:staffFoundationSql+"\n-- drift"},rcRevisionLedger),/requires exact PAP-2225 0208 Running Class revision admission/);
 assert.throws(()=>run({...rcRevisionBefore,"0208_renamed.sql":rcRevisionSql},rcRevisionLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,rcRevisionLedger,"after"),/not all migrations applied/);
});

const planCatalogName="0209_product_plan_catalog.sql";
const planCatalogSql=readFileSync(new URL("../migrations/"+planCatalogName,import.meta.url),"utf8");
const planCatalogBefore={...rcRevisionBefore,[rcRevisionName]:rcRevisionSql};
const planCatalogLedger=Object.keys(planCatalogBefore);
test("PAP-2396 exact Product Plan catalog only after 0208; rejects drift, rename and missing migration",()=>{
 const sources={...planCatalogBefore,[planCatalogName]:planCatalogSql};
 assert.deepEqual(run(sources,planCatalogLedger).pending,[planCatalogName]);
 assert.equal(run(sources,[...planCatalogLedger,planCatalogName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[planCatalogName]:planCatalogSql+"\n-- drift"},planCatalogLedger),/requires exact PAP-2396 0209 Product Plan catalog admission/);
 assert.throws(()=>run({...sources,[rcRevisionName]:rcRevisionSql+"\n-- drift"},planCatalogLedger),/requires exact PAP-2396 0209 Product Plan catalog admission/);
 assert.throws(()=>run({...planCatalogBefore,"0209_renamed.sql":planCatalogSql},planCatalogLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,planCatalogLedger,"after"),/not all migrations applied/);
});

const inactiveStaffName="0210_inactive_manual_staff_affiliation.sql";
const inactiveStaffSql=readFileSync(new URL("../migrations/"+inactiveStaffName,import.meta.url),"utf8");
const inactiveStaffBefore={...planCatalogBefore,[planCatalogName]:planCatalogSql};
const inactiveStaffLedger=Object.keys(inactiveStaffBefore);
test("PAP-2392 exact inactive Staff affiliation only after 0209; rejects drift, rename and missing migration",()=>{
 const sources={...inactiveStaffBefore,[inactiveStaffName]:inactiveStaffSql};
 assert.deepEqual(run(sources,inactiveStaffLedger).pending,[inactiveStaffName]);
 assert.equal(run(sources,[...inactiveStaffLedger,inactiveStaffName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[inactiveStaffName]:inactiveStaffSql+"\n-- drift"},inactiveStaffLedger),/requires exact PAP-2392 0210 inactive Staff affiliation admission/);
 assert.throws(()=>run({...sources,[planCatalogName]:planCatalogSql+"\n-- drift"},inactiveStaffLedger),/requires exact PAP-2392 0210 inactive Staff affiliation admission/);
 assert.throws(()=>run({...inactiveStaffBefore,"0210_renamed.sql":inactiveStaffSql},inactiveStaffLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,inactiveStaffLedger,"after"),/not all migrations applied/);
});

const editorialLifecycleName="0211_piner_post_editorial_lifecycle.sql";
const editorialLifecycleSql=readFileSync(new URL("../migrations/"+editorialLifecycleName,import.meta.url),"utf8");
const editorialLifecycleBefore={...inactiveStaffBefore,[inactiveStaffName]:inactiveStaffSql};
const editorialLifecycleLedger=Object.keys(editorialLifecycleBefore);
test("PAP-2400 exact Editorial lifecycle only after 0210; rejects drift, rename, missing and unapplied predecessor",()=>{
 const sources={...editorialLifecycleBefore,[editorialLifecycleName]:editorialLifecycleSql};
 assert.deepEqual(run(sources,editorialLifecycleLedger).pending,[editorialLifecycleName]);
 assert.equal(run(sources,[...editorialLifecycleLedger,editorialLifecycleName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[editorialLifecycleName]:editorialLifecycleSql+"\n-- drift"},editorialLifecycleLedger),/requires exact PAP-2400 0211 Editorial lifecycle admission/);
 assert.throws(()=>run({...sources,[inactiveStaffName]:inactiveStaffSql+"\n-- drift"},editorialLifecycleLedger),/requires exact PAP-2400 0211 Editorial lifecycle admission/);
 assert.throws(()=>run({...editorialLifecycleBefore,"0211_renamed.sql":editorialLifecycleSql},editorialLifecycleLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,editorialLifecycleLedger.slice(0,-1)),/requires exact PAP-2400 0211 Editorial lifecycle admission/);
 assert.throws(()=>run(sources,editorialLifecycleLedger,"after"),/not all migrations applied/);
 assert.throws(()=>run({...sources,"0212_unrelated.sql":"DROP TRIGGER unrelated;"},[...editorialLifecycleLedger,editorialLifecycleName]),/requires explicit migration admission/);
});

const missionMetadataName="0212_learning_mission_category_metadata.sql";
const missionMetadataSql=readFileSync(new URL("../migrations/"+missionMetadataName,import.meta.url),"utf8");
const missionMetadataBefore={...editorialLifecycleBefore,[editorialLifecycleName]:editorialLifecycleSql};
const missionMetadataLedger=Object.keys(missionMetadataBefore);
test("PAP-2403 exact Mission metadata only after 0211; rejects drift, rename, unapplied predecessor and unrelated trigger",()=>{
 const sources={...missionMetadataBefore,[missionMetadataName]:missionMetadataSql};
 const exact=/requires exact PAP-2403 0212 Mission metadata admission/;
 assert.deepEqual(run(sources,missionMetadataLedger).pending,[missionMetadataName]);
 assert.equal(run(sources,[...missionMetadataLedger,missionMetadataName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[missionMetadataName]:missionMetadataSql+"\n-- drift"},missionMetadataLedger),exact);
 assert.throws(()=>run({...sources,[missionMetadataName]:"CREATE TABLE unrelated (id TEXT);"},missionMetadataLedger),exact);
 assert.throws(()=>run({...sources,[editorialLifecycleName]:editorialLifecycleSql+"\n-- drift"},missionMetadataLedger),exact);
 assert.throws(()=>run({...missionMetadataBefore,"0212_renamed.sql":missionMetadataSql},missionMetadataLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,missionMetadataLedger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,missionMetadataLedger,"after"),/not all migrations applied/);
 assert.throws(()=>run({...sources,"0213_unrelated.sql":"CREATE TRIGGER arbitrary AFTER UPDATE ON unrelated BEGIN SELECT 1; END;"},[...missionMetadataLedger,missionMetadataName]),/requires explicit migration admission/);
});

const websiteMetadataName="0213_acquisition_website_interest.sql";
const websiteMetadataSql=readFileSync(new URL("../migrations/"+websiteMetadataName,import.meta.url),"utf8");
const websiteMetadataBefore={...missionMetadataBefore,[missionMetadataName]:missionMetadataSql};
const websiteMetadataLedger=Object.keys(websiteMetadataBefore);
test("PAP-2427 exact website metadata only after 0212; rejects drift, rename, missing predecessor and unrelated trigger",()=>{
 const sources={...websiteMetadataBefore,[websiteMetadataName]:websiteMetadataSql};
 const exact=/requires exact PAP-2427 0213 Website metadata admission/;
 assert.deepEqual(run(sources,websiteMetadataLedger).pending,[websiteMetadataName]);
 assert.equal(run(sources,[...websiteMetadataLedger,websiteMetadataName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[websiteMetadataName]:websiteMetadataSql+"\n-- drift"},websiteMetadataLedger),exact);
 assert.throws(()=>run({...sources,[websiteMetadataName]:"CREATE TABLE unrelated (id TEXT);"},websiteMetadataLedger),exact);
 assert.throws(()=>run({...sources,[missionMetadataName]:missionMetadataSql+"\n-- drift"},websiteMetadataLedger),exact);
 assert.throws(()=>run({...websiteMetadataBefore,"0213_renamed.sql":websiteMetadataSql},websiteMetadataLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,websiteMetadataLedger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,websiteMetadataLedger,"after"),/not all migrations applied/);
 assert.throws(()=>run({...sources,"0214_unrelated.sql":"CREATE TRIGGER arbitrary AFTER UPDATE ON unrelated BEGIN SELECT 1; END;"},[...websiteMetadataLedger,websiteMetadataName]),/requires explicit migration admission/);
});

const personViewName="0214_person_view_support_sessions.sql";
const personViewSql=readFileSync(new URL("../migrations/"+personViewName,import.meta.url),"utf8");
const personViewBefore={...websiteMetadataBefore,[websiteMetadataName]:websiteMetadataSql};
const personViewLedger=Object.keys(personViewBefore);
test("PAP-2456 exact Person VIEW structural migration only after real 0213; deny SQL and predecessor drift",()=>{
 const sources={...personViewBefore,[personViewName]:personViewSql};
 const exact=/requires exact PAP-2456 0214 Person VIEW persistence admission/;
 assert.equal(createHash("sha256").update(personViewSql).digest("hex"),"5ebd7daa41549b9bc8d741f64ab8f9537387d9934c61ed782e7698a68d9bc673");
 assert.deepEqual(run(sources,personViewLedger).pending,[personViewName]);
 assert.equal(run(sources,[...personViewLedger,personViewName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[personViewName]:personViewSql+"\n-- drift"},personViewLedger),exact);
 assert.throws(()=>run({...sources,[personViewName]:"CREATE TABLE unrelated (id TEXT);"},personViewLedger),exact);
 assert.throws(()=>run({...sources,[websiteMetadataName]:websiteMetadataSql+"\n-- drift"},personViewLedger),exact);
 assert.throws(()=>run({...personViewBefore,"0214_renamed.sql":personViewSql},personViewLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,personViewLedger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,personViewLedger,"after"),/not all migrations applied/);
 assert.throws(()=>run({...sources,"0215_unrelated.sql":"CREATE TRIGGER arbitrary AFTER UPDATE ON unrelated BEGIN SELECT 1; END;"},[...personViewLedger,personViewName]),/requires explicit migration admission/);
});

const photoEvidenceName="0215_workforce_checkin_photo_evidence.sql";
const photoEvidenceSql=readFileSync(new URL("../migrations/"+photoEvidenceName,import.meta.url),"utf8");
const photoEvidenceBefore={...personViewBefore,[personViewName]:personViewSql};
const photoEvidenceLedger=Object.keys(photoEvidenceBefore);
test("PAP-1435 exact Staff photo evidence only after real 0214; deny changed SQL and predecessor",()=>{
 const sources={...photoEvidenceBefore,[photoEvidenceName]:photoEvidenceSql};
 const exact=/requires exact PAP-1435 0215 Staff photo evidence admission/;
 assert.equal(createHash("sha256").update(photoEvidenceSql).digest("hex"),"dd7398d318e2878da49504fbe719447c292251c1ae56429e8b7a2b56999c748c");
 assert.deepEqual(run(sources,photoEvidenceLedger).pending,[photoEvidenceName]);
 assert.equal(run(sources,[...photoEvidenceLedger,photoEvidenceName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[photoEvidenceName]:photoEvidenceSql+"\n-- drift"},photoEvidenceLedger),exact);
 assert.throws(()=>run({...sources,[photoEvidenceName]:"CREATE TABLE unrelated (id TEXT);"},photoEvidenceLedger),exact);
 assert.throws(()=>run({...sources,[personViewName]:personViewSql+"\n-- drift"},photoEvidenceLedger),exact);
 assert.throws(()=>run({...photoEvidenceBefore,"0215_renamed.sql":photoEvidenceSql},photoEvidenceLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,photoEvidenceLedger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,photoEvidenceLedger,"after"),/not all migrations applied/);
 assert.throws(()=>run({...sources,"0216_unrelated.sql":"CREATE TRIGGER arbitrary AFTER UPDATE ON unrelated BEGIN SELECT 1; END;"},[...photoEvidenceLedger,photoEvidenceName]),/requires explicit migration admission/);
});

const originBindingName="0216_person_view_origin_bindings.sql";
const originBindingSql=readFileSync(new URL("../migrations/"+originBindingName,import.meta.url),"utf8");
const originBindingBefore={...photoEvidenceBefore,[photoEvidenceName]:photoEvidenceSql};
const originBindingLedger=Object.keys(originBindingBefore);
test("PAP-2455 exact Person VIEW origin binding only after real 0215; deny drift and unrelated SQL",()=>{
 const sources={...originBindingBefore,[originBindingName]:originBindingSql};
 const exact=/requires exact PAP-2455 0216 Person VIEW origin binding admission/;
 assert.equal(createHash("sha256").update(originBindingSql).digest("hex"),"f9eed50531101da2e29e8276a249ee814d20204c91808ec9b545c0c52a038ddc");
 assert.deepEqual(run(sources,originBindingLedger).pending,[originBindingName]);
 assert.equal(run(sources,[...originBindingLedger,originBindingName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[originBindingName]:originBindingSql+"\n-- drift"},originBindingLedger),exact);
 assert.throws(()=>run({...sources,[originBindingName]:"CREATE TABLE unrelated (id TEXT);"},originBindingLedger),exact);
 assert.throws(()=>run({...sources,[photoEvidenceName]:photoEvidenceSql+"\n-- drift"},originBindingLedger),exact);
 assert.throws(()=>run({...originBindingBefore,"0216_renamed.sql":originBindingSql},originBindingLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,originBindingLedger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,originBindingLedger,"after"),/not all migrations applied/);
 assert.throws(()=>run({...sources,"0217_unrelated.sql":"CREATE TRIGGER arbitrary AFTER UPDATE ON unrelated BEGIN SELECT 1; END;"},[...originBindingLedger,originBindingName]),/requires explicit migration admission/);
});


const checklistName="0217_delivery_opening_checklist.sql";
const checklistSql=readFileSync(new URL("../migrations/"+checklistName,import.meta.url),"utf8");
const checklistBefore={...originBindingBefore,[originBindingName]:originBindingSql};
const checklistLedger=Object.keys(checklistBefore);
test("PAP-2485 exact Checklist structural SQL and predecessor only after applied 0216; deny drift and unrelated SQL",()=>{
 const sources={...checklistBefore,[checklistName]:checklistSql};
 const exact=/requires exact PAP-2485 0217 Checklist admission/;
 assert.equal(createHash("sha256").update(checklistSql).digest("hex"),"e8a3fcccabb3748002da512d45445727fc2260ebb0e0aa0e4fbeccc416b045b9");
 assert.deepEqual(run(sources,checklistLedger).pending,[checklistName]);
 assert.equal(run(sources,[...checklistLedger,checklistName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[checklistName]:checklistSql+"\n-- drift"},checklistLedger),exact);
 assert.throws(()=>run({...sources,[checklistName]:"CREATE TABLE unrelated (id TEXT);"},checklistLedger),exact);
 assert.throws(()=>run({...sources,[originBindingName]:originBindingSql+"\n-- drift"},checklistLedger),exact);
 assert.throws(()=>run({...checklistBefore,"0217_renamed.sql":checklistSql},checklistLedger),/requires explicit migration admission/);
 assert.throws(()=>run(sources,checklistLedger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,checklistLedger,"after"),/not all migrations applied/);
 assert.throws(()=>run({...sources,"0218_unrelated.sql":"CREATE TRIGGER arbitrary AFTER UPDATE ON unrelated BEGIN SELECT 1; END;"},[...checklistLedger,checklistName]),/requires explicit migration admission/);
});
test("PAP-2485 actual repository migration manifest and exact predecessor ledger admit only the reviewed 0217 successor",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=checklistName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<checklistName);
 assert.equal(ledger.at(-1),originBindingName);
 const receipt=run(sources,ledger);
 assert.equal(receipt.ledgerHead,originBindingName);
 assert.deepEqual(receipt.pending,[checklistName]);
 assert.equal(receipt.result,"PASS");
 assert.equal(run(sources,[...ledger,checklistName],"after").result,"PASS");
});

const guestVisitMigrationName="0218_pinoria_guest_house_visit.sql";
const guestVisitMigrationSql=readFileSync(new URL("../migrations/"+guestVisitMigrationName,import.meta.url),"utf8");
test("PAP-2474 exact Guest structural migration and predecessor only after applied 0217",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=guestVisitMigrationName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<guestVisitMigrationName);
 const exact=/requires exact PAP-2474 0218 Guest House Visit admission/;
 assert.equal(ledger.at(-1),checklistName);
 assert.equal(createHash("sha256").update(guestVisitMigrationSql).digest("hex"),"f54798183c61da986c0a03f89b47e4919524dedf93e0dc24f8c351a0ad0b760e");
 assert.equal(run(sources,ledger).result,"PASS");
 assert.deepEqual(run(sources,ledger).pending,[guestVisitMigrationName]);
 assert.equal(run(sources,[...ledger,guestVisitMigrationName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[guestVisitMigrationName]:guestVisitMigrationSql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run({...sources,[guestVisitMigrationName]:"CREATE TABLE unrelated (id TEXT);"},ledger),exact);
 assert.throws(()=>run({...sources,[checklistName]:checklistSql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 const renamed={...sources,"0218_renamed.sql":guestVisitMigrationSql};delete renamed[guestVisitMigrationName];
 assert.throws(()=>run(renamed,ledger),/requires explicit migration admission/);
 assert.throws(()=>run({...sources,"0219_unrelated.sql":"CREATE TRIGGER arbitrary AFTER UPDATE ON unrelated BEGIN SELECT 1; END;"},[...ledger,guestVisitMigrationName]),/requires explicit migration admission/);
});

const checkoutEvidenceMigrationName="0219_workforce_checkout_photo_evidence.sql";
test("PAP-2495 exact checkout evidence structural migration and predecessor only after applied 0218",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=checkoutEvidenceMigrationName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<checkoutEvidenceMigrationName);
 const sql=sources[checkoutEvidenceMigrationName],exact=/requires exact PAP-2495 0219 dual-phase Camera admission/;
 assert.equal(ledger.at(-1),guestVisitMigrationName);
 assert.equal(createHash("sha256").update(sql).digest("hex"),"80e9f83467493bb61b94ced1a310cfc74701468d073203e45c5a0176d31f5b14");
 assert.deepEqual(run(sources,ledger).pending,[checkoutEvidenceMigrationName]);
 assert.equal(run(sources,[...ledger,checkoutEvidenceMigrationName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[checkoutEvidenceMigrationName]:sql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run({...sources,[checkoutEvidenceMigrationName]:"CREATE TABLE unrelated (id TEXT);"},ledger),exact);
 assert.throws(()=>run({...sources,[guestVisitMigrationName]:guestVisitMigrationSql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 const renamed={...sources,"0219_renamed.sql":sql};delete renamed[checkoutEvidenceMigrationName];
 assert.throws(()=>run(renamed,ledger),/requires explicit migration admission/);
});

const customStaffMigrationName="0220_staff_custom_role_identity.sql";
test("PAP-2512 exact custom Staff identity structural migration and predecessor only after applied 0219",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=customStaffMigrationName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<customStaffMigrationName);
 const sql=sources[customStaffMigrationName],exact=/requires exact PAP-2512 0220 custom Staff identity admission/;
 assert.equal(ledger.at(-1),checkoutEvidenceMigrationName);
 assert.equal(createHash("sha256").update(sql).digest("hex"),"a5905a0db0366c549410f5f4ae63c95444ed05952d2a9587a18acabff7612e1e");
 assert.deepEqual(run(sources,ledger).pending,[customStaffMigrationName]);
 assert.equal(run(sources,[...ledger,customStaffMigrationName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[customStaffMigrationName]:sql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run({...sources,[customStaffMigrationName]:"CREATE TABLE unrelated (id TEXT);"},ledger),exact);
 assert.throws(()=>run({...sources,[checkoutEvidenceMigrationName]:sources[checkoutEvidenceMigrationName]+"\n-- drift"},ledger),exact);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 const renamed={...sources,"0220_renamed.sql":sql};delete renamed[customStaffMigrationName];
 assert.throws(()=>run(renamed,ledger),/requires explicit migration admission/);
});

const staffBankMigrationName="0221_workforce_staff_current_bank_profile.sql";
test("PAP-2538 exact Staff bank structural SQL only after applied 0220; reject drift and renamed SQL",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=staffBankMigrationName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<staffBankMigrationName);
 const sql=sources[staffBankMigrationName],exact=/requires exact PAP-2538 0221 Staff bank profile admission/;
 assert.equal(ledger.at(-1),customStaffMigrationName);
 assert.equal(createHash("sha256").update(sql).digest("hex"),"965a80a340e1c1cb68d3fe4e3bff83479dcad1a251dcfdc7784903b827131f6b");
 assert.deepEqual(run(sources,ledger).pending,[staffBankMigrationName]);
 assert.equal(run(sources,[...ledger,staffBankMigrationName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[staffBankMigrationName]:sql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run({...sources,[staffBankMigrationName]:"CREATE TABLE unrelated (id TEXT);"},ledger),exact);
 assert.throws(()=>run({...sources,[customStaffMigrationName]:sources[customStaffMigrationName]+"\n-- drift"},ledger),exact);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 const renamed={...sources,"0221_renamed.sql":sql};delete renamed[staffBankMigrationName];
 assert.throws(()=>run(renamed,ledger),/requires explicit migration admission/);
});

const giftMigrationName="0222_pinoria_student_house_gift.sql";
test("PAP-2768 exact Gift structural SQL only after applied 0221; reject drift, rename, and predecessor gap",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=giftMigrationName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<giftMigrationName),sql=sources[giftMigrationName],exact=/requires exact PAP-2768 0222 Student House Gift admission/;
 assert.equal(ledger.at(-1),staffBankMigrationName);
 assert.equal(createHash("sha256").update(sql).digest("hex"),"e53b707db34c664beb5b7a87de02deffaaca7e386eb84c554192608035f1119e");
 assert.deepEqual(run(sources,ledger).pending,[giftMigrationName]);
 assert.equal(run(sources,[...ledger,giftMigrationName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[giftMigrationName]:sql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run({...sources,[giftMigrationName]:"CREATE TABLE unrelated (id TEXT);"},ledger),exact);
 assert.throws(()=>run({...sources,[staffBankMigrationName]:sources[staffBankMigrationName]+"\n-- drift"},ledger),exact);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 const renamed={...sources,"0222_renamed.sql":sql};delete renamed[giftMigrationName];
 assert.throws(()=>run(renamed,ledger),/requires explicit migration admission/);
});

const subscriptionCompatibilityMigrationName="0223_subscription_contractual_compatibility.sql";
test("PAP-2796 exact Stage 1 compatibility SQL only after applied 0222; no fence, drift, rename, or predecessor gap",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=subscriptionCompatibilityMigrationName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<subscriptionCompatibilityMigrationName),sql=sources[subscriptionCompatibilityMigrationName],exact=/requires exact PAP-2796 0223 contractual compatibility admission/;
 assert.equal(ledger.at(-1),giftMigrationName);
 assert.equal(createHash("sha256").update(sql).digest("hex"),"b7116ae1c953710323c8561ac2fd578b9087217fc89e76533755174d47621eaa");
 assert.doesNotMatch(sql,/CREATE\s+TRIGGER\s+service_unit_retired_insert_guard/i);
 assert.deepEqual(run(sources,ledger).pending,[subscriptionCompatibilityMigrationName]);
 assert.equal(run(sources,[...ledger,subscriptionCompatibilityMigrationName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[subscriptionCompatibilityMigrationName]:sql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run({...sources,[subscriptionCompatibilityMigrationName]:"CREATE TABLE unrelated (id TEXT);"},ledger),exact);
 assert.throws(()=>run({...sources,[giftMigrationName]:sources[giftMigrationName]+"\n-- drift"},ledger),exact);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 const renamed={...sources,"0223_renamed.sql":sql};delete renamed[subscriptionCompatibilityMigrationName];
 assert.throws(()=>run(renamed,ledger),/requires explicit migration admission/);
});

const globalTagMigrationName="0224_global_tag_registry.sql";
test("PAP-2850 exact Global Tag structural migration requires the applied exact 0223 predecessor",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=globalTagMigrationName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<globalTagMigrationName),sql=sources[globalTagMigrationName],exact=/requires exact PAP-2850 0224 Global Tag registry admission/;
 assert.equal(ledger.at(-1),subscriptionCompatibilityMigrationName);
 assert.equal(createHash("sha256").update(sql).digest("hex"),"8ba1beadc9d1b03188745cc5bd974a6a01a9413069e66f477eadda21f38dc26d");
 assert.deepEqual(run(sources,ledger).pending,[globalTagMigrationName]);
 assert.equal(run(sources,[...ledger,globalTagMigrationName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[globalTagMigrationName]:sql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run({...sources,[globalTagMigrationName]:"CREATE TABLE unrelated (id TEXT);"},ledger),exact);
 assert.throws(()=>run({...sources,[subscriptionCompatibilityMigrationName]:sources[subscriptionCompatibilityMigrationName]+"\n-- drift"},ledger),exact);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,[...ledger.slice(0,-1),globalTagMigrationName]),/non-prefix ledger divergence/);
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 const renamed={...sources,"0224_renamed.sql":sql};delete renamed[globalTagMigrationName];
 assert.throws(()=>run(renamed,ledger),/requires explicit migration admission/);
 const unrelated={...sources,"0225_unrelated_trigger.sql":"CREATE TRIGGER unrelated BEFORE INSERT ON access_users BEGIN SELECT RAISE(ABORT,'unrelated'); END;"};
 assert.throws(()=>run(unrelated,[...ledger,globalTagMigrationName]),/requires explicit migration admission/);
});

const tagAssociationMigrationName="0225_global_tag_associations.sql";
test("PAP-2864 exact Global Tag association migration requires applied exact 0224 predecessor",()=>{
 const dir=new URL("../migrations/",import.meta.url);
 const sources=Object.fromEntries(readdirSync(dir).filter(n=>n.endsWith(".sql")&&n<=tagAssociationMigrationName).map(n=>[n,readFileSync(new URL(n,dir),"utf8")]));
 const ledger=Object.keys(sources).sort().filter(n=>n<tagAssociationMigrationName),sql=sources[tagAssociationMigrationName],exact=/requires exact PAP-2864 0225 Global Tag associations admission/;
 assert.equal(ledger.at(-1),globalTagMigrationName);
 assert.equal(createHash("sha256").update(sql).digest("hex"),"81f420bcbbb611b2c0bee018f72a5dd14c144be00f992c33f059900389db94f0");
 assert.deepEqual(run(sources,ledger).pending,[tagAssociationMigrationName]);
 assert.equal(run(sources,[...ledger,tagAssociationMigrationName],"after").result,"PASS");
 assert.throws(()=>run({...sources,[tagAssociationMigrationName]:sql+"\n-- drift"},ledger),exact);
 assert.throws(()=>run({...sources,[tagAssociationMigrationName]:"CREATE TABLE unrelated (id TEXT);"},ledger),exact);
 assert.throws(()=>run({...sources,[globalTagMigrationName]:sources[globalTagMigrationName]+"\n-- drift"},ledger),exact);
 assert.throws(()=>run(sources,ledger.slice(0,-1)),exact);
 assert.throws(()=>run(sources,[...ledger.slice(0,-1),tagAssociationMigrationName]),/non-prefix ledger divergence/);
 assert.throws(()=>run(sources,ledger,"after"),/not all migrations applied/);
 const renamed={...sources,"0225_renamed.sql":sql};delete renamed[tagAssociationMigrationName];
 assert.throws(()=>run(renamed,ledger),/requires explicit migration admission/);
});

test("PAP-2877 admits only the exact Global Tag writer cutover after the exact applied predecessor", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const name = "0226_global_tag_association_cutover.sql";
  const sources = Object.fromEntries(readdirSync(dir).filter(file => file.endsWith(".sql") && file <= name)
    .map(file => [file, readFileSync(new URL(file, dir), "utf8")]));
  const ledger = Object.keys(sources).sort().filter(file => file < name);
  const predecessor = ledger.at(-1);
  const exact = /requires exact PAP-2877 0226 Global Tag writer cutover admission/;
  assert.equal(predecessor, "0225_global_tag_associations.sql");
  assert.deepEqual(run(sources, ledger).pending, [name]);
  assert.equal(run(sources, [...ledger, name], "after").result, "PASS");
  assert.throws(() => run({ ...sources, [name]: sources[name] + "\n-- drift" }, ledger), exact);
  assert.throws(() => run({ ...sources, [predecessor]: sources[predecessor] + "\n-- drift" }, ledger), exact);
  assert.throws(() => run(sources, ledger.slice(0, -1)), exact);
});

test("PAP-2911 admits only exact multi-Teacher migration after exact 0226", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const name = "0227_workforce_multi_teacher_responsibility.sql";
  const sources = Object.fromEntries(readdirSync(dir).filter(file => file.endsWith(".sql") && file <= name)
    .map(file => [file, readFileSync(new URL(file, dir), "utf8")]));
  const ledger = Object.keys(sources).sort().filter(file => file < name);
  const predecessor = ledger.at(-1);
  const exact = /requires exact PAP-2911 0227 multi-Teacher admission/;
  assert.equal(predecessor, "0226_global_tag_association_cutover.sql");
  assert.deepEqual(run(sources, ledger).pending, [name]);
  assert.equal(run(sources, [...ledger, name], "after").result, "PASS");
  assert.throws(() => run({ ...sources, [name]: sources[name] + "\n-- drift" }, ledger), exact);
  assert.throws(() => run({ ...sources, [predecessor]: sources[predecessor] + "\n-- drift" }, ledger), exact);
  assert.throws(() => run(sources, ledger.slice(0, -1)), exact);
});


test("PAP-2920 admits only exact custom hours migration after exact 0228", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const name = "0229_workforce_custom_effective_hours.sql";
  const sources = Object.fromEntries(readdirSync(dir).filter(file => file.endsWith(".sql") && file <= name)
    .map(file => [file, readFileSync(new URL(file, dir), "utf8")]));
  const ledger = Object.keys(sources).sort().filter(file => file < name);
  const predecessor = ledger.at(-1);
  const exact = /requires exact PAP-2920 0229 custom hours admission/;
  assert.equal(predecessor, "0228_learning_mission_lesson_sources.sql");
  assert.deepEqual(run(sources, ledger).pending, [name]);
  assert.equal(run(sources, [...ledger, name], "after").result, "PASS");
  assert.throws(() => run({ ...sources, [name]: sources[name] + "\n-- drift" }, ledger), exact);
  assert.throws(() => run({ ...sources, [predecessor]: sources[predecessor] + "\n-- drift" }, ledger), exact);
  assert.throws(() => run(sources, ledger.slice(0, -1)), exact);
});

test("PAP-1351 admits only exact subscription consumption migration after exact 0230", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const name = "0231_subscription_diary_consumption.sql";
  const sources = Object.fromEntries(readdirSync(dir).filter(file => file.endsWith(".sql") && file <= name)
    .map(file => [file, readFileSync(new URL(file, dir), "utf8")]));
  const ledger = Object.keys(sources).sort().filter(file => file < name);
  const predecessor = ledger.at(-1);
  const exact = /requires exact PAP-1351 0231 subscription consumption admission/;
  assert.equal(predecessor, "0230_parent_contact_channels.sql");
  assert.deepEqual(run(sources, ledger).pending, [name]);
  assert.equal(run(sources, [...ledger, name], "after").result, "PASS");
  assert.throws(() => run({ ...sources, [name]: sources[name] + "\n-- drift" }, ledger), exact);
  assert.throws(() => run({ ...sources, [predecessor]: sources[predecessor] + "\n-- drift" }, ledger), exact);
  assert.throws(() => run({...sources,"0232_extra.sql":"CREATE TABLE extra(id TEXT);"},ledger),exact);
  assert.throws(() => run(sources, ledger.slice(0, -1)), exact);
});

test("PAP-2965 Sky Garden admits only the audited complete Staging wave", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const names = readdirSync(dir).filter(n => n.endsWith(".sql") && n <= "0241_pinoria_garden_showcase.sql").sort();
  const sources = Object.fromEntries(names.map(n => [n,readFileSync(new URL(n,dir),"utf8")]));
  const ledger = names.filter(n => n < "0232");
  const wave = names.slice(ledger.length);
  assert.equal(wave.length,10);
  assert.deepEqual(run(sources,ledger).pending,wave);
  assert.equal(run(sources,names,"after").result,"PASS");
  const exact = /requires exact PAP-2965/;
  for(const n of [ledger.at(-1),...wave]){
    assert.throws(()=>run({...sources,[n]:sources[n]+"\n-- drift"},ledger),exact);
  }
  assert.throws(()=>run(sources,[...ledger,wave[0]]),exact);
  assert.throws(()=>run({...sources,"0242_extra.sql":"CREATE TABLE extra(id TEXT);"},ledger),exact);
  const incomplete = {...sources};
  delete incomplete[wave[4]];
  assert.throws(()=>run(incomplete,ledger),exact);
});

test("PAP-2975 exact Gift pair and recorded first-step recovery only",()=>{
 const names=["0243_classroom_inactive_manual_inclusion.sql","0244_pinoria_gift_visit_order.sql","0245_pinoria_set_member_display_name.sql"];
 const sources=Object.fromEntries(names.map(file=>[file,readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8")]));
 for(const count of [1,2]){
   const applied=names.slice(0,count);
   run(sources,applied);
   for(const file of names)assert.throws(()=>run({...sources,[file]:sources[file]+" "},applied),/PAP-2975/);
   assert.throws(()=>run({...sources,"0246_extra.sql":"SELECT 1;"},applied),/PAP-2975/);
 }
 assert.throws(()=>run(sources,[]),/PAP-2975/);
 run(sources,names,"after");
});

test("PAP-3003 only the rehearsed Gift migration on 0245",()=>{
 const names=["0245_pinoria_set_member_display_name.sql","0246_pinoria_staff_session_gift.sql"];
 const src=Object.fromEntries(names.map(f=>[f,readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8")]));
 const applied=names.slice(0,1);
 run(src,applied);
 for(const f of names)assert.throws(()=>run({...src,[f]:src[f]+" "},applied),/PAP-3003/);
 assert.throws(()=>run({...src,"0247_extra.sql":"SELECT 1;"},applied),/PAP-3003/);
 assert.throws(()=>run(src,[]),/PAP-3003/);
 run(src,names,"after");
});

test("PAP-3015 admission binds the exact predecessor, content and single pending change",()=>{
 const names=["0246_pinoria_staff_session_gift.sql","0247_delivery_class_closing.sql"];
 const src=Object.fromEntries(names.map(f=>[f,readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8")]));
 const applied=names.slice(0,1);
 run(src,applied);run(src,names,"after");
 for(const f of names)assert.throws(()=>run({...src,[f]:src[f]+" "},applied),/PAP-3015/);
 assert.throws(()=>run({...src,"0248_extra.sql":"SELECT 1;"},applied),/PAP-3015/);
 assert.throws(()=>run(src,[]),/PAP-3015/);
});

test("PAP-3087 admits only exact subscription migrations and prefix retry", () => {
  const names = ["0248_training_academy.sql","0249_subscription_v2_offers.sql","0250_historical_bill_import.sql"];
  const sources = Object.fromEntries(names.map(file =>
    [file, readFileSync(new URL("../migrations/" + file, import.meta.url), "utf8")]));
  for (const n of [1, 2]) {
    const applied = names.slice(0, n);
    assert.deepEqual(run(sources, applied).pending, names.slice(n));
    for (const file of names) {
      assert.throws(() => run({...sources, [file]: sources[file] + "-- drift"}, applied), /PAP-3087/);
    }
    assert.throws(() => run({...sources, "0251_extra.sql": "CREATE TABLE extra(id);"}, applied), /PAP-3087/);
  }
  assert.equal(run(sources, names, "after").result, "PASS");
});

test("PAP-3152 admits only exact 0253 action intent audit migration after exact 0252", () => {
  const names = ["0252_shift_leader_handoffs.sql", "0253_tos_action_intent_events.sql"];
  const sources = Object.fromEntries(names.map(file =>
    [file, readFileSync(new URL("../migrations/" + file, import.meta.url), "utf8")]));
  const applied = names.slice(0, 1);
  assert.deepEqual(run(sources, applied).pending, [names[1]]);
  assert.equal(run(sources, names, "after").result, "PASS");
  for (const file of names) {
    assert.throws(() => run({...sources, [file]: sources[file] + "-- drift"}, applied), /PAP-3152/);
  }
  assert.throws(() => run({...sources, "0254_extra.sql": "CREATE TABLE extra(id);"}, applied), /PAP-3152/);
  assert.throws(() => run(sources, []), /PAP-3152/);
});

test("PAP-3142 admits only exact 0254 Companion V2 migration after exact 0253", () => {
  const names = ["0253_tos_action_intent_events.sql", "0254_companion_catalog_v2.sql"];
  const sources = Object.fromEntries(names.map(file =>
    [file, readFileSync(new URL("../migrations/" + file, import.meta.url), "utf8")]));
  const applied = names.slice(0, 1);
  assert.deepEqual(run(sources, applied).pending, [names[1]]);
  assert.equal(run(sources, names, "after").result, "PASS");
  for (const file of names) {
    assert.throws(() => run({...sources, [file]: sources[file] + "-- drift"}, applied), /PAP-3142/);
  }
  assert.throws(() => run({...sources, "0255_extra.sql": "CREATE TABLE extra(id);"}, applied), /PAP-3142/);
  assert.throws(() => run(sources, []), /PAP-3152/);
});

test("PAP-3165 admits only exact 0256 BO news briefings migration after exact 0255", () => {
  const names = ["0255_pinoria_garden_station_no_window.sql", "0256_bo_news_briefings.sql"];
  const sources = Object.fromEntries(names.map(file =>
    [file, readFileSync(new URL("../migrations/" + file, import.meta.url), "utf8")]));
  const applied = names.slice(0, 1);
  assert.deepEqual(run(sources, applied).pending, [names[1]]);
  assert.equal(run(sources, names, "after").result, "PASS");
  for (const file of names) {
    assert.throws(() => run({...sources, [file]: sources[file] + "-- drift"}, applied), /PAP-3165/);
  }
  assert.throws(() => run({...sources, "0257_extra.sql": "CREATE TABLE extra(id);"}, applied), /PAP-3165/);
  assert.throws(() => run(sources, []), /PAP-2947/);
});

test("PAP-3166 admits only exact 0257 Companion V2 Care migration after exact 0256", () => {
  const names = ["0256_bo_news_briefings.sql", "0257_companion_v2_care.sql"];
  const sources = Object.fromEntries(names.map(file =>
    [file, readFileSync(new URL("../migrations/" + file, import.meta.url), "utf8")]));
  const applied = names.slice(0, 1);
  assert.deepEqual(run(sources, applied).pending, [names[1]]);
  assert.equal(run(sources, names, "after").result, "PASS");
  for (const file of names) {
    assert.throws(() => run({...sources, [file]: sources[file] + "-- drift"}, applied), /PAP-3166/);
  }
  assert.throws(() => run({...sources, "0258_extra.sql": "CREATE TABLE extra(id);"}, applied), /PAP-3166/);
  assert.throws(() => run(sources, []), /PAP-3165/);
});
