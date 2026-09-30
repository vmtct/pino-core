import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,BASELINE_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedger,validateCanonicalTargetSet,
  validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,verifySchemaObjects,verifyConversationInvariant,verifyMigrationRunJobs
} from './prod-migration-0099.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const baseline=canonicalLedger(files,{includeTarget:false});
const complete=canonicalLedger(files,{includeTarget:true});
const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0099.yml',import.meta.url),'utf8');

test('canonical 0099 file is terminal after exact 0098 predecessor and isolated set is exact',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.equal(baseline.at(-1)?.name,BASELINE_FILENAME);
  assert.equal(complete.at(-1)?.name,TARGET_FILENAME);
  assert.equal(complete.length,baseline.length+1);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,BASELINE_FILENAME]),/Isolated 0099 set drift/);
});
test('production ledger accepts exact full pre-0099 baseline and exact 0099 completion only',()=>{
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:'READY',head:'0098'});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:'ALREADY_COMPLETE',head:'0099'});
  assert.deepEqual(verifyPostflight(complete,files),{state:'PASS',head:'0099'});
  assert.throws(()=>classifyProductionLedger(baseline.slice(0,-1),files),/not exact canonical/);
});
test('ordered ledger supports duplicate numeric prefixes without ambiguity',()=>{
  const tail=complete.slice(-6).map(row=>row.name);
  assert.deepEqual(tail,[
    '0095_access_staff_password_change_required.sql',
    '0095_workforce_shift_role_assignment.sql',
    '0096_workforce_teaching_session_time_basis.sql',
    '0097_workforce_week_control.sql',
    '0098_access_staff_password_reset_challenges.sql',
    '0099_pancake_conversation_deep_link.sql',
  ]);
  assert.equal(complete.at(-1)?.id,100);
});
test('postflight requires reviewed 0099 schema definitions',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:'CREATE '+type+' '+name+' '+(EXPECTED_SQL_FRAGMENTS[name]??[]).join(' ')}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
});
test('workflow verifies reviewed 0099 and Pancake 0094 predecessor invariants',()=>{
  for(const [,name] of EXPECTED_SCHEMA_OBJECTS)assert.match(workflow,new RegExp(name));
  assert.match(workflow,/conversation\-invariant/);
  assert.match(workflow,/prod-migration-0094\.mjs postflight-schema/);
  assert.match(workflow,/prod-migration-0094\.mjs external-identity-invariant/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
});
test('0099 conversation invariant requires zero orphans and singleton settings',()=>{
  assert.deepEqual(verifyConversationInvariant([{results:[{orphan_count:0,setting_count:1}]}]),{state:'PASS',orphanCount:0,settingCount:1});
  assert.throws(()=>verifyConversationInvariant([{results:[{orphan_count:1,setting_count:1}]}]),/invariant/);
  assert.throws(()=>verifyConversationInvariant([{results:[{orphan_count:0,setting_count:0}]}]),/invariant/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:99,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,99);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
