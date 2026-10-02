import test from "node:test";import assert from "node:assert/strict";import fs from "node:fs";
import {readFileSync} from "node:fs";
import {TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedger,validateCanonicalTargetSet,validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,expectedSchemaSqlFromMigration,verifyDisplayInvariant} from "./prod-migration-0099.mjs";
const files=fs.readdirSync(new URL("../migrations/",import.meta.url)),baseline=canonicalLedger(files,{includeTarget:false}),complete=canonicalLedger(files,{includeTarget:true});
const workflow=fs.readFileSync(new URL("../.github/workflows/core-production-migration-0099.yml",import.meta.url),"utf8");
test("canonical 0099 file and isolated set are exact",()=>{assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);assert.equal(complete.at(-1).name,TARGET_FILENAME);assert.equal(complete.some(row=>row.name.startsWith("0100_")),false);});
test("production ledger accepts exact 0098 baseline and 0099 completion only",()=>{assert.deepEqual(classifyProductionLedger(baseline,files),{state:"READY",head:"0098"});assert.deepEqual(classifyProductionLedger(complete,files),{state:"ALREADY_COMPLETE",head:"0099"});assert.deepEqual(verifyPostflight(complete,files),{state:"PASS",head:"0099"});});
test("postflight requires reviewed 0099 schema",()=>{const sql=readFileSync("migrations/0099_display_runtime_platform_foundation.sql","utf8"),expected=expectedSchemaSqlFromMigration(sql),rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:expected.get(name)}));assert.equal(verifySchemaObjects([{results:rows}],sql).objects,EXPECTED_SCHEMA_OBJECTS.length);assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}],sql),/schema objects missing/);const weakened=rows.map(row=>row.name==="display_runtime_sessions"?{...row,sql:row.sql.replace("unique check(length(token_hash)=64)","")}:row);assert.throws(()=>verifySchemaObjects([{results:weakened}],sql),/schema definition drift/);});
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

test("0099 exact schema proof rejects weakened table and index definitions",()=>{const sql=readFileSync("migrations/0099_display_runtime_platform_foundation.sql","utf8");const expected=expectedSchemaSqlFromMigration(sql);const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:expected.get(name)}));assert.equal(verifySchemaObjects([{results:rows}],sql).definitions,"EXACT");const weakTable=rows.map(r=>({...r}));weakTable.find(r=>r.name==="display_definitions").sql=weakTable.find(r=>r.name==="display_definitions").sql.replace("between 1 and 96","between 1 and 95");assert.throws(()=>verifySchemaObjects([{results:weakTable}],sql),/schema definition drift/);const weakIndex=rows.map(r=>({...r}));weakIndex.find(r=>r.name==="idx_display_devices_center").sql="CREATE INDEX idx_display_devices_center ON display_devices(center_id)";assert.throws(()=>verifySchemaObjects([{results:weakIndex}],sql),/schema definition drift/);});
test('advanced canonical ledger preserves completed 0099 authority',()=>{const files=fs.readdirSync('migrations');const complete=canonicalLedger(files);const advanced=[...complete,{id:complete.length+1,name:'0100_specialty_foundation_v1.sql'}];assert.deepEqual(classifyProductionLedger(advanced,files),{state:'ALREADY_COMPLETE',head:'0099'});});
