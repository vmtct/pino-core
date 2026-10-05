import test from "node:test";import assert from "node:assert/strict";import fs from "node:fs";
import {TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedger,validateCanonicalTargetSet,validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,verifySpecialtyInvariant} from "./prod-migration-0100.mjs";
const files=fs.readdirSync(new URL("../migrations/",import.meta.url)),baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});
const workflow=fs.readFileSync(new URL("../.github/workflows/core-production-migration-0100.yml",import.meta.url),"utf8");
test("canonical 0100 file and isolated set are exact",()=>{assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);});
test("canonical 0100 ledger stops at target even when future migrations exist",()=>{assert.equal(complete.length,baseline.length+1);assert.equal(complete.at(-1)?.name,TARGET_FILENAME);});
test("production ledger accepts exact 0099 baseline and canonical completion at or beyond 0100",()=>{assert.deepEqual(classifyProductionLedger(baseline,files),{state:"READY",head:"0099"});assert.deepEqual(classifyProductionLedger(complete,files),{state:"ALREADY_COMPLETE",head:"0100"});const canonical=files.filter(v=>/^\\d{4}_.+\\.sql$/.test(v)).sort().map((name,index)=>({id:index+1,name}));const through0101=canonical.slice(0,canonical.findIndex(row=>row.name==="0101_pinoria_starter_onboarding.sql")+1);assert.deepEqual(classifyProductionLedger(through0101,files),{state:"ALREADY_COMPLETE",head:"0101"});assert.throws(()=>classifyProductionLedger([...complete,{id:complete.length+1,name:"9999_drift.sql"}],files),/canonical ledger containing 0100/);assert.deepEqual(verifyPostflight(complete,files),{state:"PASS",head:"0100"});});
test("postflight requires reviewed 0100 schema",()=>{const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:name==="display_runtime_sessions"?"CREATE TABLE display_runtime_sessions(token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash)=64), launched_by_user_id TEXT, effective_scope_type TEXT, expires_at TEXT)":"CREATE "+type+" "+name+" "+(EXPECTED_SQL_FRAGMENTS[name]??[]).join(" ")}));assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);const weakened=rows.map(row=>row.name==="specialty_purchases"?{...row,sql:"CREATE TABLE specialty_purchases(specialty_offer_id TEXT, bill_id TEXT)"}:row);assert.throws(()=>verifySchemaObjects([{results:weakened}]),/policy_source/);});
test("specialty invariant requires zero invalid rows",()=>{assert.deepEqual(verifySpecialtyInvariant([{results:[{invalid_count:0}]}]),{state:"PASS",invalidCount:0});assert.throws(()=>verifySpecialtyInvariant([{results:[{invalid_count:1}]}]),/invariant/);});

test("0100 production workflow is fail-safe and checks current + previous schema",()=>{
  assert.match(workflow,/Core Production Migration 0100/);
  assert.match(workflow,/APPLY_PRODUCTION_MIGRATION_0100/);
  assert.match(workflow,/0100_specialty_foundation_v1\.sql/);
  assert.match(workflow,/prod-migration-0100\.mjs postflight-schema/);
  assert.match(workflow,/prod-migration-0100\.mjs specialty-invariant/);
  assert.match(workflow,/prod-migration-0094\.mjs postflight-schema/);
  assert.match(workflow,/prod-migration-0094\.mjs external-identity-invariant/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
  assert.match(workflow,/fail "Production ledger changed after preflight\."/);
  assert.match(workflow,/neither exact 0094 nor exact 0100/);
});

test("0100 mutation edge revalidates Founder authority and main after final ledger reread",()=>{
  const apply=workflow.slice(workflow.indexOf("- name: Apply reviewed canonical migration 0100 only"),workflow.indexOf("- name: Postflight exact 0100 invariants"));
  const ledger=apply.lastIndexOf("recheck-ledger.json"), authority=apply.lastIndexOf("assert-live-issue-authority.sh"), main=apply.lastIndexOf("/git/ref/heads/main"), mutate=apply.lastIndexOf("wrangler d1 execute");
  assert.ok(ledger>=0 && authority>ledger && main>authority && mutate>main,"authority/main must be revalidated after final ledger reread and before D1 mutation");
});

test("0100 mutation writes canonical migration id instead of wave-local numbering",()=>{const apply=workflow.slice(workflow.indexOf("- name: Apply reviewed canonical migration 0100 only"),workflow.indexOf("- name: Postflight exact 0100 invariants"));assert.match(apply,/canonicalLedger/);assert.match(apply,/INSERT INTO d1_migrations/);assert.doesNotMatch(apply,/wrangler d1 migrations apply/);});

