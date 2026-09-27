import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,canonicalLedgerPrefix,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,
  verifyBillingInvariant,verifyMigrationRunJobs
} from './prod-migration-0091.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const e90=canonicalLedgerPrefix(files,90),e91=canonicalLedgerPrefix(files,91),e92=canonicalLedgerPrefix(files,92),e93=canonicalLedgerPrefix(files,93);
const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0091.yml',import.meta.url),'utf8');

test('canonical 0091 file and isolated set are exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,'0090_membership_contractual_end.sql']),/Isolated 0091 set drift/);
});
test('production ledger accepts exact 0090 baseline and exact 0091 completion only',()=>{
  assert.deepEqual(classifyProductionLedger(e90,files),{state:'READY',head:'0090'});
  assert.deepEqual(classifyProductionLedger(e91,files),{state:'ALREADY_COMPLETE',head:'0091'});
  assert.deepEqual(classifyProductionLedger(e92,files),{state:'ALREADY_COMPLETE',head:'0092'});
  assert.deepEqual(classifyProductionLedger(e93,files),{state:'ALREADY_COMPLETE',head:'0093'});
  assert.throws(()=>classifyProductionLedger(e93.map((row,index)=>index===92?{...row,name:'0093_drift.sql'}:row),files),/not exact canonical/);
  assert.deepEqual(verifyPostflight(e91,files),{state:'PASS',head:'0091'});
  assert.throws(()=>classifyProductionLedger(e90.slice(0,-1),files),/not exact canonical/);
});
test('postflight requires reviewed Billing schema objects',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
});
test('workflow verifies Billing matrix, contract and financial invariants',()=>{
  for(const [,name] of EXPECTED_SCHEMA_OBJECTS)assert.match(workflow,new RegExp(name));
  assert.match(workflow,/plan_count/);
  assert.match(workflow,/contract_violations/);
  assert.match(workflow,/financial_violations/);
  assert.match(workflow,/bill_void_financial_guard/);
  assert.match(workflow,/bill_item_sale_authority_guard/);
  assert.match(workflow,/voided_at IS NOT NULL/);
  assert.match(workflow,/billing-invariant/);
});
test('Billing invariant requires 18 plans and zero violations',()=>{
  assert.deepEqual(verifyBillingInvariant([{results:[{plan_count:18,contract_violations:0,financial_violations:0}]}]),{
    state:'PASS',plans:18,contractViolations:0,financialViolations:0,
  });
  assert.throws(()=>verifyBillingInvariant([{results:[{plan_count:17,contract_violations:0,financial_violations:0}]}]),/verification failed/);
  assert.throws(()=>verifyBillingInvariant([{results:[{plan_count:18,contract_violations:1,financial_violations:0}]}]),/verification failed/);
  assert.throws(()=>verifyBillingInvariant([{results:[{plan_count:18,contract_violations:0,financial_violations:1}]}]),/verification failed/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:91,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,91);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
