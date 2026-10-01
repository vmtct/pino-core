import test from "node:test";import assert from "node:assert/strict";import fs from "node:fs";
import {TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedger,validateCanonicalTargetSet,validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,verifyDisplayInvariant} from "./prod-migration-0099.mjs";
const files=fs.readdirSync(new URL("../migrations/",import.meta.url)),baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});
const workflow=fs.readFileSync(new URL("../.github/workflows/core-production-migration-0099.yml",import.meta.url),"utf8");
test("canonical 0099 file and isolated set are exact",()=>{assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);});
test("production ledger accepts exact 0098 baseline and 0099 completion only",()=>{assert.deepEqual(classifyProductionLedger(baseline,files),{state:"READY",head:"0098"});assert.deepEqual(classifyProductionLedger(complete,files),{state:"ALREADY_COMPLETE",head:"0099"});assert.deepEqual(verifyPostflight(complete,files),{state:"PASS",head:"0099"});});
test("postflight requires reviewed 0099 schema",()=>{const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:name==="display_runtime_sessions"?"CREATE TABLE display_runtime_sessions(token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash)=64), launched_by_user_id TEXT, effective_scope_type TEXT, expires_at TEXT)":"CREATE "+type+" "+name+" "+(EXPECTED_SQL_FRAGMENTS[name]??[]).join(" ")}));assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);const weakened=rows.map(row=>row.name==="display_runtime_sessions"?{...row,sql:"CREATE TABLE display_runtime_sessions(token_hash TEXT, launched_by_user_id TEXT, effective_scope_type TEXT, expires_at TEXT)"}:row);assert.throws(()=>verifySchemaObjects([{results:weakened}]),/token_hash must remain NOT NULL UNIQUE/);});
test("display invariant requires zero invalid rows",()=>{assert.deepEqual(verifyDisplayInvariant([{results:[{invalid_count:0}]}]),{state:"PASS",invalidCount:0});assert.throws(()=>verifyDisplayInvariant([{results:[{invalid_count:1}]}]),/invariant/);});

test("0099 production workflow is fail-safe and checks current + previous schema",()=>{
  assert.match(workflow,/Core Production Migration 0099/);
  assert.match(workflow,/APPLY_PRODUCTION_MIGRATION_0099/);
  assert.match(workflow,/0099_display_runtime_platform_foundation\.sql/);
  assert.match(workflow,/prod-migration-0099\.mjs postflight-schema/);
  assert.match(workflow,/prod-migration-0099\.mjs display-invariant/);
  assert.match(workflow,/prod-migration-0094\.mjs postflight-schema/);
  assert.match(workflow,/prod-migration-0094\.mjs external-identity-invariant/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
  assert.match(workflow,/fail "Production ledger changed after preflight\."/);
  assert.match(workflow,/neither exact 0098 nor exact 0099/);
});

test("0099 mutation edge revalidates Founder authority and main after final ledger reread",()=>{
  const apply=workflow.slice(workflow.indexOf("- name: Apply reviewed canonical migration 0099 only"),workflow.indexOf("- name: Postflight exact 0099 invariants"));
  const ledger=apply.lastIndexOf("recheck-ledger.json"), authority=apply.lastIndexOf("assert-live-issue-authority.sh"), main=apply.lastIndexOf("/git/ref/heads/main"), mutate=apply.lastIndexOf("wrangler d1 execute");
  assert.ok(ledger>=0 && authority>ledger && main>authority && mutate>main,"authority/main must be revalidated after final ledger reread and before D1 mutation");
});

test("0099 workflow reconciles schema-present ledger gap only after safety checks",()=>{const r=workflow.slice(workflow.indexOf("- name: Reconcile applied 0099 schema into canonical ledger"),workflow.indexOf("- name: Apply reviewed canonical migration 0099 only"));assert.match(r,/PRAGMA foreign_key_check/);assert.match(r,/display-invariant/);assert.match(r,/assert-live-issue-authority/);assert.match(r,/INSERT INTO d1_migrations/);assert.doesNotMatch(r,/migrations apply/);});
