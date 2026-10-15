import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {TARGET_FILENAMES,canonicalLedger,validateCanonicalTargetSet,validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,REQUIRED_SCHEMA_OBJECTS,REQUIRED_SCHEMA_NAMES,verifySchema} from './prod-migration-wave-0106-0109.mjs';

const files=fs.readdirSync(new URL('../migrations/',import.meta.url));
const baseline=canonicalLedger(files),complete=canonicalLedger(files,{includeTargets:true});

test('exact 0106-0109 wave is bounded and ordered',()=>{
  assert.deepEqual(validateCanonicalTargetSet(files),TARGET_FILENAMES);
  assert.deepEqual(validateIsolatedTargetSet(TARGET_FILENAMES),TARGET_FILENAMES);
  assert.equal(complete.length,baseline.length+4);
  assert.equal(complete.at(-1).name,'0109_workforce_legacy_teacher_responsibility_bridge.sql');
});

test('ledger accepts only exact 0105 baseline or exact 0109 completion',()=>{
  assert.deepEqual(classifyProductionLedger(baseline,files),{state:'READY',head:'0105'});
  assert.deepEqual(classifyProductionLedger(complete,files),{state:'ALREADY_COMPLETE',head:'0109'});
  assert.deepEqual(verifyPostflight(complete,files),{state:'PASS',head:'0109'});
  assert.throws(()=>classifyProductionLedger(complete.slice(0,-1),files),/neither exact 0105 baseline nor exact 0109/);
  assert.throws(()=>classifyProductionLedger([...complete,{id:complete.length+1,name:'9999_unknown.sql'}],files),/neither exact 0105 baseline nor exact 0109/);
});

test('isolated wave rejects missing or foreign migration files',()=>{
  assert.throws(()=>validateIsolatedTargetSet(TARGET_FILENAMES.slice(1)),/drift/);
  assert.throws(()=>validateIsolatedTargetSet([...TARGET_FILENAMES,'0105_specialty_path_archive_fence.sql']),/drift/);
});

test('target SQL corpus contains every safety-critical schema proof fragment',()=>{
  const corpus=TARGET_FILENAMES.map(file=>fs.readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8')).join('\n').toLowerCase().replace(/\s+/g,' ');
  assert.ok(REQUIRED_SCHEMA_NAMES.length>=25);
  for(const [name,spec] of Object.entries(REQUIRED_SCHEMA_OBJECTS)){
    assert.ok(corpus.includes(name.toLowerCase()),name);
    for(const fragment of spec.requires) assert.ok(corpus.includes(fragment.toLowerCase().replace(/\s+/g,' ')),`${name}: ${fragment}`);
  }
});

test('schema verifier rejects missing, wrong-type and definition drift',()=>{
  const rows=Object.entries(REQUIRED_SCHEMA_OBJECTS).map(([name,spec])=>({name,type:spec.type,sql:`CREATE ${spec.type} ${name} ${spec.requires.join(' ')}`}));
  assert.deepEqual(verifySchema([{results:rows}]),{state:'PASS',count:REQUIRED_SCHEMA_NAMES.length});
  assert.throws(()=>verifySchema([{results:rows.slice(1)}]),/missing/);
  assert.throws(()=>verifySchema([{results:rows.map((r,i)=>i? r:{...r,type:'view'})}]),/type drift/);
  assert.throws(()=>verifySchema([{results:rows.map((r,i)=>i? r:{...r,sql:'CREATE table '+r.name})}]),/definition drift/);
});
