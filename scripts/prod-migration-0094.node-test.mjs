import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedgerPrefix,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,
  verifyExternalIdentityInvariant,verifyMigrationRunJobs
} from './prod-migration-0094.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const baseline=canonicalLedgerPrefix(files,93),complete=canonicalLedgerPrefix(files,94);
const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0094.yml',import.meta.url),'utf8');

test('canonical 0094 file and isolated set are exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,"0093_subscription_enrollment_neutralization.sql"]),/Isolated 0094 set drift/);
});
test('production ledger accepts exact 0093 baseline and exact 0094 completion only',()=>{
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:'READY',head:'0093'});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:'ALREADY_COMPLETE',head:'0094'});
  assert.deepEqual(verifyPostflight(complete,files),{state:'PASS',head:'0094'});
  assert.throws(()=>classifyProductionLedger(baseline.slice(0,-1),files),/not exact canonical/);
});
test('postflight requires reviewed 0094 schema definitions',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:'CREATE '+type+' '+name+' '+(EXPECTED_SQL_FRAGMENTS[name]??[]).join(' ')}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
  const drifted=rows.map(row=>({...row})); drifted[0].sql='CREATE '+drifted[0].type+' '+drifted[0].name;
  assert.throws(()=>verifySchemaObjects([{results:drifted}]),/definition drift/);
});
test('workflow verifies reviewed 0094 schema and invariant',()=>{
  for(const [,name] of EXPECTED_SCHEMA_OBJECTS)assert.match(workflow,new RegExp(name));
  assert.match(workflow,/external\-identity\-invariant/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
  assert.match(workflow,/prod-migration-0093\.mjs postflight-schema/);
  assert.match(workflow,/prod-migration-0093\.mjs workforce-containment-invariant/);
});
test('0094 external identity invariant requires zero orphans',()=>{
  assert.deepEqual(verifyExternalIdentityInvariant([{results:[{orphan_count:0}]}]),{state:'PASS',orphanCount:0});
  assert.throws(()=>verifyExternalIdentityInvariant([{results:[{orphan_count:1}]}]),/invariant/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:93,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,93);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
