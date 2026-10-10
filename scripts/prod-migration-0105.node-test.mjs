import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {TARGET_FILENAME,BASELINE_FILENAME,EXPECTED_TRIGGERS,canonicalLedger,targetLedgerEntry,validateCanonicalTargetSet,validateIsolatedTargetSet,validateUniqueMigrationOrdinals,classifyProductionLedger,verifyPostflight,verifySchemaTriggers} from "./prod-migration-0105.mjs";

const files=fs.readdirSync(new URL("../migrations/",import.meta.url));
const baseline=canonicalLedger(files,{includeTarget:false});
const complete=canonicalLedger(files,{includeTarget:true});
const workflow=fs.readFileSync(new URL("../.github/workflows/core-production-migration-0105.yml",import.meta.url),"utf8");

test("canonical 0105 target follows exact 0104 baseline with unique numeric ordinals",()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.equal(targetLedgerEntry(files).name,TARGET_FILENAME);
  assert.equal(complete.at(-1)?.name,TARGET_FILENAME);
  assert.equal(baseline.at(-1)?.name,BASELINE_FILENAME);
  assert.equal(complete.length,baseline.length+1);
  assert.ok(validateUniqueMigrationOrdinals(files).includes(TARGET_FILENAME));
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:"READY",head:"0104"});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:"ALREADY_COMPLETE",head:"0105"});
  assert.deepEqual(verifyPostflight(complete,files),{state:"PASS",head:"0105"});
});

test("0105 verifier requires every Specialty archived-Path statement-time trigger",()=>{
  const rows=EXPECTED_TRIGGERS.map(name=>({type:"trigger",name,sql:`CREATE TRIGGER ${name} BEFORE INSERT ON x WHEN status='ACTIVE' BEGIN SELECT RAISE(ABORT,'SPECIALTY_PATH_ARCHIVED'); END`}));
  assert.deepEqual(verifySchemaTriggers([{results:rows}]),{state:"PASS",triggers:EXPECTED_TRIGGERS.length});
  assert.throws(()=>verifySchemaTriggers([{results:rows.slice(0,-1)}]),/triggers missing/);
  assert.throws(()=>verifySchemaTriggers([{results:rows.map((row,i)=>i?row:{...row,sql:"CREATE TRIGGER drift"})}]),/trigger drift/);
});

test("0105 workflow is one-shot fail-safe authority",()=>{
  assert.match(workflow,/Core Production Migration 0105/);
  assert.match(workflow,/APPLY_PRODUCTION_MIGRATION_0105/);
  assert.match(workflow,/0105_specialty_path_archive_fence\.sql/);
  assert.match(workflow,/prod-migration-0105\.mjs postflight-schema/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
  assert.match(workflow,/group: pino-core-production/);
});

test("0105 mutation edge revalidates Founder authority and main after final ledger reread",()=>{
  const apply=workflow.slice(workflow.indexOf("- name: Apply reviewed canonical migration 0105 only"),workflow.indexOf("- name: Postflight exact 0105 invariants"));
  const ledger=apply.lastIndexOf("recheck-ledger.json"),authority=apply.lastIndexOf("assert-live-issue-authority.sh"),main=apply.lastIndexOf("/git/ref/heads/main"),mutate=apply.lastIndexOf("wrangler d1 migrations apply");
  assert.ok(ledger>=0&&authority>ledger&&main>authority&&mutate>main);
});
