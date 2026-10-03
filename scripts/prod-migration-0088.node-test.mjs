import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,canonicalLedgerPrefix,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,
  verifyEmptyChangeSets,verifyMigrationRunJobs
} from './prod-migration-0088.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const e87=canonicalLedgerPrefix(files,87),e88=canonicalLedgerPrefix(files,88),e89=canonicalLedgerPrefix(files,89),e90=canonicalLedgerPrefix(files,90),e91=canonicalLedgerPrefix(files,91),e92=canonicalLedgerPrefix(files,92),e93=canonicalLedgerPrefix(files,93);
const modern=files.filter(v=>/^\d{4}_.+\.sql$/.test(v)).sort().map((name,index)=>({id:index+1,name}));

test('canonical 0088 file and isolated set are exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,'0087_pinoria_unified_presence.sql']),/Isolated 0088 set drift/);
});
test('production ledger accepts exact 0087 baseline and exact 0088/0089/0090/0091 completion',()=>{
  assert.deepEqual(classifyProductionLedger(e87,files),{state:'READY',head:'0087'});
  assert.deepEqual(classifyProductionLedger(e88,files),{state:'ALREADY_COMPLETE',head:'0088'});
  assert.deepEqual(classifyProductionLedger(e89,files),{state:'ALREADY_COMPLETE',head:'0089'});
  assert.deepEqual(classifyProductionLedger(e90,files),{state:'ALREADY_COMPLETE',head:'0090'});
  assert.deepEqual(classifyProductionLedger(e91,files),{state:'ALREADY_COMPLETE',head:'0091'});
  assert.deepEqual(classifyProductionLedger(e92,files),{state:'ALREADY_COMPLETE',head:'0092'});
  assert.deepEqual(classifyProductionLedger(e93,files),{state:'ALREADY_COMPLETE',head:'0093'});
  assert.deepEqual(classifyProductionLedger(modern,files),{state:'ALREADY_COMPLETE',head:String(modern.length).padStart(4,'0')});
  assert.throws(()=>classifyProductionLedger(modern.map((row,index)=>index===101?{...row,name:'0101_drift.sql'}:row),files),/canonical superseding ledger/);
  assert.deepEqual(verifyPostflight(e88,files),{state:'PASS',head:'0088'});
  assert.deepEqual(verifyPostflight(modern,files),{state:'PASS',head:String(modern.length).padStart(4,'0')});
  assert.throws(()=>classifyProductionLedger(e87.slice(0,-1),files),/not exact canonical/);
});
test('postflight requires every reviewed 0088 schema object',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
});
test('0088 migration leaves AI change-set table empty',()=>{
  assert.deepEqual(verifyEmptyChangeSets([{results:[{change_sets:0}]}]),{state:'PASS',change_sets:0});
  assert.throws(()=>verifyEmptyChangeSets([{results:[{change_sets:1}]}]),/must be empty/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:7,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,7);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
