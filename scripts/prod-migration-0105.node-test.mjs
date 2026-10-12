import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {TARGET_FILENAME,BASELINE_FILENAME,EXPECTED_TRIGGERS,canonicalLedger,canonicalFullLedger,targetLedgerEntry,validateCanonicalTargetSet,validateIsolatedTargetSet,validateUniqueMigrationOrdinals,classifyProductionLedger,verifyPostflight,verifySchemaTriggers,canonicalTriggerDefinitions,verifyCiAuthority} from "./prod-migration-0105.mjs";

const files=fs.readdirSync(new URL("../migrations/",import.meta.url));
const baseline=canonicalLedger(files,{includeTarget:false});
const complete=canonicalLedger(files,{includeTarget:true});
const highestOrdinal=Math.max(...files.map(name=>Number(name.match(/^(\d{4})_/)?.[1]??-1)));
const futureOrdinal=String(highestOrdinal+1).padStart(4,"0");
const futureFiles=[...files,`${futureOrdinal}_future_authority_refresh.sql`];
const superseded=canonicalFullLedger(futureFiles);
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
  assert.deepEqual(classifyProductionLedger(superseded,futureFiles),{state:"ALREADY_SUPERSEDED",head:futureOrdinal});
  assert.throws(()=>classifyProductionLedger([...superseded,{id:superseded.length+1,name:"9999_unknown.sql"}],futureFiles),/not exact canonical/);
});

test("0105 verifier requires exact canonical Specialty archived-Path trigger definitions",()=>{
  const canonicalSql=fs.readFileSync(new URL("../migrations/0105_specialty_path_archive_fence.sql",import.meta.url),"utf8");
  const definitions=canonicalTriggerDefinitions(canonicalSql);
  const rows=EXPECTED_TRIGGERS.map(name=>({type:"trigger",name,sql:definitions.get(name)}));
  assert.deepEqual(verifySchemaTriggers([{results:rows}],canonicalSql),{state:"PASS",triggers:EXPECTED_TRIGGERS.length});
  assert.throws(()=>verifySchemaTriggers([{results:rows.slice(0,-1)}],canonicalSql),/triggers missing/);
  const disabled=rows.map((row,i)=>i?row:{...row,sql:row.sql.replace("when not exists","when 0 and not exists")});
  assert.throws(()=>verifySchemaTriggers([{results:disabled}],canonicalSql),/trigger drift/);
  const misbound=rows.map((row,i)=>i?row:{...row,sql:row.sql.replace("on specialty_families","on specialty_modules")});
  assert.throws(()=>verifySchemaTriggers([{results:misbound}],canonicalSql),/trigger drift/);
  const wrongAbort=rows.map((row,i)=>i?row:{...row,sql:row.sql.replace("'SPECIALTY_PATH_ARCHIVED'","'WRONG_ABORT'")});
  assert.throws(()=>verifySchemaTriggers([{results:wrongAbort}],canonicalSql),/trigger drift/);
  const literalCase=rows.map((row,i)=>i?row:{...row,sql:row.sql.replace("'ACTIVE'","'active'")});
  assert.throws(()=>verifySchemaTriggers([{results:literalCase}],canonicalSql),/trigger drift/);
  const abortCase=rows.map((row,i)=>i?row:{...row,sql:row.sql.replace("'SPECIALTY_PATH_ARCHIVED'","'specialty_path_archived'")});
  assert.throws(()=>verifySchemaTriggers([{results:abortCase}],canonicalSql),/trigger drift/);
});

test("0105 workflow selects newest exact-main CI by immutable run id",()=>{
  const selectors=[...workflow.matchAll(/workflow_runs\[\]\|select\(\.head_sha==\$sha\)\]\|sort_by\(\.id\)\|last \/\/ empty/g)];
  assert.equal(selectors.length,2);
  assert.doesNotMatch(workflow,/sort_by\(\.updated_at \/\/ \.created_at/);
  const runs=[{id:101,updated_at:"2026-10-10T05:00:00Z"},{id:102,updated_at:"2026-10-10T02:00:00Z"}].sort((a,b)=>a.id-b.id);
  assert.equal(runs.at(-1).id,102);
});

test("0105 exact-main CI authority binds run id and run attempt",()=>{
  const sha="a".repeat(40),good={id:101,run_attempt:1,head_sha:sha,status:"completed",conclusion:"success"};
  assert.deepEqual(verifyCiAuthority(good,{sha}),{runId:101,runAttempt:1});
  assert.deepEqual(verifyCiAuthority(good,{sha,runId:101,runAttempt:1}),{runId:101,runAttempt:1});
  assert.throws(()=>verifyCiAuthority({...good,run_attempt:2},{sha,runId:101,runAttempt:1}),/attempt changed/);
  assert.throws(()=>verifyCiAuthority({...good,status:"in_progress",conclusion:null},{sha,runId:101,runAttempt:1}),/not terminal success/);
  assert.throws(()=>verifyCiAuthority({...good,conclusion:"failure"},{sha,runId:101,runAttempt:1}),/not terminal success/);
  assert.throws(()=>verifyCiAuthority({...good,id:102},{sha,runId:101,runAttempt:1}),/run id changed/);
});

test("0105 workflow is one-shot fail-safe authority",()=>{
  assert.match(workflow,/Core Production Migration 0105/);
  assert.match(workflow,/APPLY_PRODUCTION_MIGRATION_0105/);
  assert.match(workflow,/0105_specialty_path_archive_fence\.sql/);
  assert.match(workflow,/prod-migration-0105\.mjs postflight-schema/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
  assert.match(workflow,/group: pino-core-production/);
  assert.match(workflow,/ALREADY_SUPERSEDED/);
  assert.match(workflow,/terminal-ledger\.json/);
  const apply=workflow.slice(workflow.indexOf("- name: Apply reviewed canonical migration 0105 only"),workflow.indexOf("- name: Postflight exact 0105 invariants"));
  assert.match(apply,/steps\.preflight\.outputs\.state == 'READY'/);
  assert.doesNotMatch(apply,/ALREADY_SUPERSEDED/);
});

test("0105 workflow postflight trigger inventory stays in exact parity with canonical verifier on both terminal paths",()=>{
    const schemaQueries=[...workflow.matchAll(/SELECT type,name,sql FROM sqlite_master WHERE name IN \(([^)]+)\) ORDER BY name/g)];
    assert.equal(schemaQueries.length,2,"already-complete and fresh-apply terminal paths must each inspect the canonical trigger inventory");
    for(const match of schemaQueries){
      const names=[...match[1].matchAll(/'([^']+)'/g)].map(entry=>entry[1]);
      assert.deepEqual(names,EXPECTED_TRIGGERS);
    }
    assert.equal((workflow.match(/prod-migration-0105\.mjs postflight-schema/g)??[]).length,2);
});


test("0105 mutation edge revalidates Founder authority, main and bound exact-main CI run attempt after final ledger reread",()=>{
  assert.match(workflow,/CI_RUN_ID=\$ci_run_id/);
  assert.match(workflow,/CI_RUN_ATTEMPT=\$ci_run_attempt/);
  const apply=workflow.slice(workflow.indexOf("- name: Apply reviewed canonical migration 0105 only"),workflow.indexOf("- name: Postflight exact 0105 invariants"));
  const ledger=apply.lastIndexOf("recheck-ledger.json"),authority=apply.lastIndexOf("assert-live-issue-authority.sh"),main=apply.lastIndexOf("/git/ref/heads/main"),ci=apply.lastIndexOf("ci-authority"),mutate=apply.lastIndexOf("wrangler d1 migrations apply");
  assert.ok(ledger>=0&&authority>ledger&&main>authority&&ci>main&&mutate>ci);
  assert.match(apply,/ci-authority[^\n]+\$CORE_SHA[^\n]+\$CI_RUN_ID[^\n]+\$CI_RUN_ATTEMPT/);
});
