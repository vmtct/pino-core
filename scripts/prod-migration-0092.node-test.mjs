import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedgerPrefix,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,
  verifyLifecycleProjectionInvariant,verifyMigrationRunJobs
} from './prod-migration-0092.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const baseline=canonicalLedgerPrefix(files,91),complete=canonicalLedgerPrefix(files,92),later=canonicalLedgerPrefix(files,93);
const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0092.yml',import.meta.url),'utf8');

test('canonical 0092 file and isolated set are exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,"0091_product_plan_billing.sql"]),/Isolated 0092 set drift/);
});
test('production ledger accepts exact 0091 baseline and exact 0092 completion only',()=>{
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:'READY',head:'0091'});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:'ALREADY_COMPLETE',head:'0092'});
  assert.deepEqual(classifyProductionLedger(later,files),{state:'ALREADY_COMPLETE',head:'0093'});
  assert.throws(()=>classifyProductionLedger(later.map((row,index)=>index===92?{...row,name:'0093_drift.sql'}:row),files),/not exact canonical/);
  assert.deepEqual(verifyPostflight(complete,files),{state:'PASS',head:'0092'});
  assert.throws(()=>classifyProductionLedger(baseline.slice(0,-1),files),/not exact canonical/);
});
test('postflight requires reviewed 0092 schema definitions',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:'CREATE '+type+' '+name+' '+(EXPECTED_SQL_FRAGMENTS[name]??[]).join(' ')}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
  const drifted=rows.map(row=>({...row})); drifted[0].sql='CREATE '+drifted[0].type+' '+drifted[0].name;
  assert.throws(()=>verifySchemaObjects([{results:drifted}]),/definition drift/);
});
test('workflow verifies reviewed 0092 schema and invariant',()=>{
  for(const [,name] of EXPECTED_SCHEMA_OBJECTS)assert.match(workflow,new RegExp(name));
  assert.match(workflow,/lifecycle\-projection\-invariant/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
});
test('0092 invariant requires zero violations',()=>{
  assert.deepEqual(verifyLifecycleProjectionInvariant([{results:[{recurring_terminal_demands:0,dated_terminal_demands:0}]}]),{state:'PASS',recurringTerminalDemands:0,datedTerminalDemands:0});
  assert.throws(()=>verifyLifecycleProjectionInvariant([{results:[{recurring_terminal_demands:1,dated_terminal_demands:0}]}]),/invariant/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:92,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,92);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
