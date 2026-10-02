import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {TARGET_FILENAMES,canonicalLedger,validateCanonicalTargetSet,validateIsolatedTargetSet,classifyProductionLedger,verifyPostflight,REQUIRED_SCHEMA_OBJECTS,REQUIRED_SCHEMA_NAMES,FORBIDDEN_SCHEMA_NAMES,verifySchema} from './prod-migration-wave-0095-0098.mjs';const files=fs.readdirSync(new URL('../migrations/',import.meta.url));const b=canonicalLedger(files),c=canonicalLedger(files,{includeTargets:true});test('exact 0095-0098 wave includes duplicate 0095 filenames in stable order',()=>{assert.deepEqual(validateCanonicalTargetSet(files),TARGET_FILENAMES);assert.deepEqual(validateIsolatedTargetSet(TARGET_FILENAMES),TARGET_FILENAMES);assert.equal(c.length,b.length+5);});test('ledger accepts exact baseline/completion only',()=>{assert.deepEqual(classifyProductionLedger(b,files),{state:'READY',head:'0094'});assert.deepEqual(classifyProductionLedger(c,files),{state:'ALREADY_COMPLETE',head:'0098'});assert.deepEqual(verifyPostflight(c,files),{state:'PASS',head:'0098'});assert.throws(()=>classifyProductionLedger(c.slice(0,-1),files));});
test('target wave schema proof covers every safety-critical definition',()=>{
  const corpus=TARGET_FILENAMES.map(file=>fs.readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8')).join('\n').toLowerCase().replace(/\s+/g,' ');
  assert.equal(REQUIRED_SCHEMA_NAMES.length,28);
  for(const [name,spec] of Object.entries(REQUIRED_SCHEMA_OBJECTS)){
    assert.match(corpus,new RegExp('\\b'+name.replace(/[.*+?^${}()|[\\]\\]/g,'\\$&')+'\\b'));
    for(const fragment of spec.requires) assert.ok(corpus.includes(fragment.toLowerCase().replace(/\s+/g,' ')),`${name}: ${fragment}`);
  }
  for(const name of FORBIDDEN_SCHEMA_NAMES) assert.ok(corpus.includes('drop trigger '+name));
});

test('schema verifier rejects missing, wrong-type, definition-drift and forbidden objects',()=>{
  const rows=Object.entries(REQUIRED_SCHEMA_OBJECTS).map(([name,spec])=>({name,type:spec.type,sql:`CREATE ${spec.type} ${name} ${spec.requires.join(' ')}`}));
  assert.deepEqual(verifySchema([{results:rows}]),{state:'PASS',count:REQUIRED_SCHEMA_NAMES.length});
  assert.throws(()=>verifySchema([{results:rows.slice(1)}]),/missing/);
  assert.throws(()=>verifySchema([{results:rows.map((r,i)=>i? r:{...r,type:'view'})}]),/type drift/);
  assert.throws(()=>verifySchema([{results:rows.map((r,i)=>i? r:{...r,sql:'CREATE table '+r.name})}]),/definition drift/);
  assert.throws(()=>verifySchema([{results:[...rows,{name:FORBIDDEN_SCHEMA_NAMES[0],type:'trigger',sql:'CREATE TRIGGER '+FORBIDDEN_SCHEMA_NAMES[0]}]}]),/Forbidden/);
});
test('advanced canonical ledger preserves completed 0095-0098 authority',()=>{const files=fs.readdirSync('migrations');const complete=canonicalLedger(files,{includeTargets:true});const advanced=[...complete,{id:complete.length+1,name:'0099_display_runtime_platform_foundation.sql'}];assert.deepEqual(classifyProductionLedger(advanced,files),{state:'ALREADY_COMPLETE',head:'0098'});});
