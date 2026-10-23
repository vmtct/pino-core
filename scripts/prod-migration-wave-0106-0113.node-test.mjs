import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TARGET_FILENAMES,canonicalLedger,validateCanonicalTargetSet,validateIsolatedTargetSet,
  classifyProductionLedger,verifyPostflight,REQUIRED_WFM_SCHEMA_OBJECTS,REQUIRED_TABLE_RULES,
  REMOVED_TRIGGER_NAMES,PRESERVED_TRIGGER_NAMES,schemaQuery,verifySchema
} from './prod-migration-wave-0106-0113.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const baseline=canonicalLedger(files),complete=canonicalLedger(files,{includeTargets:true});

const workflowSource=fs.readFileSync(new URL('../.github/workflows/core-production-migrations-0106-0113.yml',import.meta.url),'utf8');

test('production migration workflow keeps terminal schema commands as real bash lines',()=>{
  assert.equal(workflowSource.includes(String.fromCharCode(96)+'n'),false);
  assert.equal((workflowSource.match(/schema_sql=\"\$\(node scripts\/prod-migration-wave-0106-0113\.mjs schema-query\)\"/g)??[]).length,2);
  assert.equal((workflowSource.match(/postflight-schema \"\$RUNNER_TEMP\/wave-schema\.json\"/g)??[]).length,2);
});

test('exact 0106-0113 wave is bounded and ordered',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),TARGET_FILENAMES);
  assert.deepEqual(validateIsolatedTargetSet(TARGET_FILENAMES),TARGET_FILENAMES);
  assert.equal(complete.length,baseline.length+8);
  assert.equal(complete.at(-1).name,'0113_specialty_definition_path_archive_decoupling.sql');
});

test('ledger accepts only exact 0105 baseline or exact 0113 completion',()=>{
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:'READY',head:'0105'});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:'ALREADY_COMPLETE',head:'0113'});
  assert.deepEqual(verifyPostflight(complete,files),{state:'PASS',head:'0113'});
  assert.throws(()=>classifyProductionLedger(complete.slice(0,-1),files),/neither exact 0105 baseline nor exact 0113/);
  assert.throws(()=>classifyProductionLedger([...complete,{id:complete.length+1,name:'9999_unknown.sql'}],files),/neither exact 0105 baseline nor exact 0113/);
});

test('isolated wave rejects missing or foreign migration files',()=>{
  assert.throws(()=>validateIsolatedTargetSet(TARGET_FILENAMES.slice(1)),/drift/);
  assert.throws(()=>validateIsolatedTargetSet([...TARGET_FILENAMES,'0105_specialty_path_archive_fence.sql']),/drift/);
});

test('target SQL corpus contains migration-specific safety intent',()=>{
  const corpus=Object.fromEntries(TARGET_FILENAMES.map(file=>[file,fs.readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8').toLowerCase().replace(/\s+/g,' ')]));
  assert.match(corpus['0110_pinoria_world_definition_permissiveness.sql'],/alter table pinoria_worlds add column display_name_v0110/);
  assert.match(corpus['0110_pinoria_world_definition_permissiveness.sql'],/alter table pinoria_world_scenes add column display_name_v0110/);
  assert.match(corpus['0111_pancake_operator_config_permissiveness.sql'],/alter table acquisition_pancake_channels/);
  for(const name of REMOVED_TRIGGER_NAMES){
    const source=(name.startsWith('specialty_family_')||name.startsWith('specialty_module_')||name.startsWith('specialty_prerequisite_')||name.startsWith('specialty_offer_')||name.startsWith('specialty_reward_'))
      ? corpus['0113_specialty_definition_path_archive_decoupling.sql']
      : corpus['0112_specialty_effect_path_archive_decoupling.sql'];
    assert.ok(source.includes(('drop trigger if exists '+name).toLowerCase())||source.includes(('drop trigger '+name).toLowerCase()),name);
  }
});

function syntheticSchemaRows(){
  const rows=[];
  for(const [name,spec] of Object.entries({...REQUIRED_WFM_SCHEMA_OBJECTS,...REQUIRED_TABLE_RULES})){
    rows.push({name,type:spec.type,sql:'CREATE '+spec.type+' '+name+' '+spec.requires.join(' ')});
  }
  for(const name of PRESERVED_TRIGGER_NAMES) rows.push({name,type:'trigger',sql:'CREATE TRIGGER '+name+' BEFORE INSERT ON x BEGIN SELECT 1; END'});
  return rows;
}

test('schema query covers required, retired and preserved objects',()=>{
  const q=schemaQuery();
  for(const name of [...Object.keys(REQUIRED_WFM_SCHEMA_OBJECTS),...Object.keys(REQUIRED_TABLE_RULES),...REMOVED_TRIGGER_NAMES,...PRESERVED_TRIGGER_NAMES]) assert.ok(q.includes("'"+name+"'"),name);
});

test('schema verifier accepts expected terminal shape and fails closed on drift',()=>{
  const rows=syntheticSchemaRows();
  const result=verifySchema([{results:rows}]);
  assert.equal(result.state,'PASS');
  assert.equal(result.removed,REMOVED_TRIGGER_NAMES.length);
  assert.equal(result.preserved,PRESERVED_TRIGGER_NAMES.length);

  assert.throws(()=>verifySchema([{results:rows.slice(1)}]),/missing/);
  assert.throws(()=>verifySchema([{results:[...rows,{name:REMOVED_TRIGGER_NAMES[0],type:'trigger',sql:'CREATE TRIGGER stale'}]}]),/still present/);
  assert.throws(()=>verifySchema([{results:rows.filter(r=>r.name!==PRESERVED_TRIGGER_NAMES[0])}]),/safety trigger missing/);
});

// TR-39 new production waves stay under existing locked migration verification without modifying package.json (legacy authority closure).
import './prod-migration-wave-tr39.node-test.mjs';
