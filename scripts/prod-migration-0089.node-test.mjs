import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,canonicalLedgerPrefix,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,
  verifyEmptySyntheticRegistry,verifyMigrationRunJobs
} from './prod-migration-0089.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const e88=canonicalLedgerPrefix(files,88),e89=canonicalLedgerPrefix(files,89),e90=canonicalLedgerPrefix(files,90),e91=canonicalLedgerPrefix(files,91),e92=canonicalLedgerPrefix(files,92),e93=canonicalLedgerPrefix(files,93);

const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0089.yml',import.meta.url),'utf8');
const schemaQueries=[...workflow.matchAll(/SELECT type,name FROM sqlite_master WHERE name IN \(([^\n]+)\) ORDER BY type,name/g)].map(m=>m[1]);


test('canonical 0089 file and isolated set are exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,'0088_ai_data_change_sets.sql']),/Isolated 0089 set drift/);
});
test('production ledger accepts exact 0088 baseline and exact 0089/0090/0091 completion',()=>{
  assert.deepEqual(classifyProductionLedger(e88,files),{state:'READY',head:'0088'});
  assert.deepEqual(classifyProductionLedger(e89,files),{state:'ALREADY_COMPLETE',head:'0089'});
  assert.deepEqual(classifyProductionLedger(e90,files),{state:'ALREADY_COMPLETE',head:'0090'});
  assert.deepEqual(classifyProductionLedger(e91,files),{state:'ALREADY_COMPLETE',head:'0091'});
  assert.deepEqual(classifyProductionLedger(e92,files),{state:'ALREADY_COMPLETE',head:'0092'});
  assert.deepEqual(classifyProductionLedger(e93,files),{state:'ALREADY_COMPLETE',head:'0093'});
  assert.throws(()=>classifyProductionLedger(e93.map((row,index)=>index===92?{...row,name:'0093_drift.sql'}:row),files),/not exact canonical/);
  assert.deepEqual(verifyPostflight(e89,files),{state:'PASS',head:'0089'});
  assert.throws(()=>classifyProductionLedger(e88.slice(0,-1),files),/not exact canonical/);
});
test('postflight requires every reviewed 0089 schema object',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
});
test('workflow postflight queries enumerate every reviewed 0089 schema object',()=>{
  assert.equal(schemaQueries.length,2,'expected already-complete and fresh-postflight schema queries');
  const expectedNames=EXPECTED_SCHEMA_OBJECTS.map(([,name])=>name).sort();
  for(const namesSql of schemaQueries){
    const actual=[...namesSql.matchAll(/'([^']+)'/g)].map(m=>m[1]).sort();
    assert.deepEqual(actual,expectedNames);
  }
});
test('0089 migration leaves synthetic registry empty',()=>{
  assert.deepEqual(verifyEmptySyntheticRegistry([{results:[{leases:0,resources:0}]}]),{state:'PASS',leases:0,resources:0});
  assert.throws(()=>verifyEmptySyntheticRegistry([{results:[{leases:1,resources:0}]}]),/must be empty/);
  assert.throws(()=>verifyEmptySyntheticRegistry([{results:[{leases:0,resources:1}]}]),/must be empty/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:9,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,9);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
