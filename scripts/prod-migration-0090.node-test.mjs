import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,canonicalLedgerPrefix,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,
  verifyNoContractDateViolations,verifyMigrationRunJobs
} from './prod-migration-0090.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const e89=canonicalLedgerPrefix(files,89),e90=canonicalLedgerPrefix(files,90),e91=canonicalLedgerPrefix(files,91),e92=canonicalLedgerPrefix(files,92),e93=canonicalLedgerPrefix(files,93);
const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0090.yml',import.meta.url),'utf8');

test('canonical 0090 file and isolated set are exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,'0089_tc_production_synthetic_registry.sql']),/Isolated 0090 set drift/);
});
test('production ledger accepts exact 0089 baseline and exact 0090/0091 completion only',()=>{
  assert.deepEqual(classifyProductionLedger(e89,files),{state:'READY',head:'0089'});
  assert.deepEqual(classifyProductionLedger(e90,files),{state:'ALREADY_COMPLETE',head:'0090'});
  assert.deepEqual(classifyProductionLedger(e91,files),{state:'ALREADY_COMPLETE',head:'0091'});
  assert.deepEqual(classifyProductionLedger(e92,files),{state:'ALREADY_COMPLETE',head:'0092'});
  assert.deepEqual(classifyProductionLedger(e93,files),{state:'ALREADY_COMPLETE',head:'0093'});
  assert.throws(()=>classifyProductionLedger(e93.map((row,index)=>index===92?{...row,name:'0093_drift.sql'}:row),files),/not exact canonical/);
  assert.deepEqual(verifyPostflight(e90,files),{state:'PASS',head:'0090'});
  assert.throws(()=>classifyProductionLedger(e89.slice(0,-1),files),/not exact canonical/);
});
test('postflight requires contractual column and both guards',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
});
test('workflow verifies every reviewed 0090 schema object and invariant',()=>{
  for(const [,name] of EXPECTED_SCHEMA_OBJECTS)assert.match(workflow,new RegExp(name));
  assert.match(workflow,/contractual_ends_on IS NOT NULL/);
  assert.match(workflow,/contractual_ends_on < service_starts_on/);
  assert.match(workflow,/contract-invariant/);
});
test('contract invariant requires zero violating rows',()=>{
  assert.deepEqual(verifyNoContractDateViolations([{results:[{violations:0}]}]),{state:'PASS',violations:0});
  assert.throws(()=>verifyNoContractDateViolations([{results:[{violations:1}]}]),/violating rows/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:9,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,9);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
