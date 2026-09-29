import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedgerPrefix,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,verifyConversationInvariant,verifyMigrationRunJobs
} from './prod-migration-0095.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const baseline=canonicalLedgerPrefix(files,94),complete=canonicalLedgerPrefix(files,95);
const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0095.yml',import.meta.url),'utf8');

test('canonical 0095 file and isolated set are exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,"0094_pancake_external_identity_foundation.sql"]),/Isolated 0095 set drift/);
});
test('production ledger accepts exact 0094 baseline and exact 0095 completion only',()=>{
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:'READY',head:'0094'});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:'ALREADY_COMPLETE',head:'0095'});
  assert.deepEqual(verifyPostflight(complete,files),{state:'PASS',head:'0095'});
  assert.throws(()=>classifyProductionLedger(baseline.slice(0,-1),files),/not exact canonical/);
});
test('postflight requires reviewed 0095 schema definitions',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:'CREATE '+type+' '+name+' '+(EXPECTED_SQL_FRAGMENTS[name]??[]).join(' ')}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
});
test('workflow verifies reviewed 0095 and predecessor 0094 invariants',()=>{
  for(const [,name] of EXPECTED_SCHEMA_OBJECTS)assert.match(workflow,new RegExp(name));
  assert.match(workflow,/conversation\-invariant/);
  assert.match(workflow,/prod-migration-0094\.mjs postflight-schema/);
  assert.match(workflow,/prod-migration-0094\.mjs external-identity-invariant/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
});
test('0095 conversation invariant requires zero orphans and singleton settings',()=>{
  assert.deepEqual(verifyConversationInvariant([{results:[{orphan_count:0,setting_count:1}]}]),{state:'PASS',orphanCount:0,settingCount:1});
  assert.throws(()=>verifyConversationInvariant([{results:[{orphan_count:1,setting_count:1}]}]),/invariant/);
  assert.throws(()=>verifyConversationInvariant([{results:[{orphan_count:0,setting_count:0}]}]),/invariant/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:95,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,95);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
