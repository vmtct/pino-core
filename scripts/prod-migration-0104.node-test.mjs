import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAME,BASELINE_FILENAME,EXPECTED_SCHEMA_OBJECTS,EXPECTED_SQL_FRAGMENTS,canonicalLedger,validateCanonicalTargetSet,
  validateIsolatedTargetSet,canonicalFullLedger,classifyProductionLedger,verifyPostflight,verifySchemaObjects,verifyConversationInvariant,verifyMigrationRunJobs
} from './prod-migration-0104.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const baseline=canonicalLedger(files,{includeTarget:false});
const complete=canonicalLedger(files,{includeTarget:true});
const full=canonicalFullLedger(files);
const workflow=fs.readFileSync(new URL('../.github/workflows/core-production-migration-0104.yml',import.meta.url),'utf8');

test('canonical 0104 file follows exact 0103 predecessor and remains valid with future migrations',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),[TARGET_FILENAME]);
  assert.equal(baseline.at(-1)?.name,BASELINE_FILENAME);
  assert.equal(complete.at(-1)?.name,TARGET_FILENAME);
  assert.equal(complete.length,baseline.length+1);
  assert.deepEqual(validateIsolatedTargetSet([TARGET_FILENAME]),[TARGET_FILENAME]);
  assert.throws(()=>validateIsolatedTargetSet([TARGET_FILENAME,BASELINE_FILENAME]),/Isolated 0104 set drift/);
});
test('production ledger accepts ready, exact-complete, or exact canonical superseded 0104 state only',()=>{
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:'READY',head:'0103'});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:'ALREADY_COMPLETE',head:'0104'});
  assert.ok(full.length>complete.length);
  assert.deepEqual(classifyProductionLedger(full,files),{state:'ALREADY_SUPERSEDED',head:full.at(-1).name.slice(0,4)});
  assert.deepEqual(verifyPostflight(complete,files),{state:'PASS',head:'0104'});
  assert.throws(()=>classifyProductionLedger(baseline.slice(0,-1),files),/not exact canonical/);
  assert.throws(()=>classifyProductionLedger([...full,{id:full.length+1,name:'9999_unknown.sql'}],files),/not exact canonical/);
});
test('ordered ledger supports duplicate numeric prefixes without ambiguity',()=>{
  const tail=complete.slice(-6).map(row=>row.name);
  assert.deepEqual(tail,[
    '0099_display_runtime_platform_foundation.sql',
    '0100_specialty_foundation_v1.sql',
    '0101_pinoria_starter_onboarding.sql',
    '0102_pinoria_world_foundation_v1.sql',
    '0103_workforce_availability_registration_control.sql',
    '0104_pancake_conversation_deep_link.sql',
  ]);
  assert.equal(complete.at(-1)?.id,105);
});
test('postflight requires reviewed 0104 schema definitions',()=>{
  const rows=EXPECTED_SCHEMA_OBJECTS.map(([type,name])=>({type,name,sql:'CREATE '+type+' '+name+' '+(EXPECTED_SQL_FRAGMENTS[name]??[]).join(' ')}));
  assert.equal(verifySchemaObjects([{results:rows}]).objects,EXPECTED_SCHEMA_OBJECTS.length);
  assert.throws(()=>verifySchemaObjects([{results:rows.slice(0,-1)}]),/schema objects missing/);
});
test('workflow verifies reviewed 0104 and Pancake 0094 predecessor invariants',()=>{
  for(const [,name] of EXPECTED_SCHEMA_OBJECTS)assert.match(workflow,new RegExp(name));
  assert.match(workflow,/conversation\-invariant/);
  assert.match(workflow,/prod-migration-0094\.mjs postflight-schema/);
  assert.match(workflow,/prod-migration-0094\.mjs external-identity-invariant/);
  assert.match(workflow,/PRAGMA foreign_key_check/);
  assert.match(workflow,/assert-live-issue-authority/);
  assert.match(workflow,/ALREADY_SUPERSEDED/);
  assert.match(workflow,/terminal-ledger\.json/);
  const apply=workflow.slice(workflow.indexOf('- name: Apply reviewed canonical migration 0104 only'),workflow.indexOf('- name: Postflight exact 0104 conversation invariants'));
  assert.match(apply,/steps\.preflight\.outputs\.state == 'READY'/);
  assert.doesNotMatch(apply,/ALREADY_SUPERSEDED/);
});
test('0104 conversation invariant requires zero orphans and singleton settings',()=>{
  assert.deepEqual(verifyConversationInvariant([{results:[{orphan_count:0,setting_count:1}]}]),{state:'PASS',orphanCount:0,settingCount:1});
  assert.throws(()=>verifyConversationInvariant([{results:[{orphan_count:1,setting_count:1}]}]),/invariant/);
  assert.throws(()=>verifyConversationInvariant([{results:[{orphan_count:0,setting_count:0}]}]),/invariant/);
});
test('migration authority consumes exactly one terminal successful migrate job',()=>{
  assert.equal(verifyMigrationRunJobs({jobs:[{id:99,name:'migrate',status:'completed',conclusion:'success'}]}).job_id,99);
  assert.throws(()=>verifyMigrationRunJobs({jobs:[{name:'migrate',status:'completed',conclusion:'failure'}]}),/not terminal success/);
});
