import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {availableWaves,waveSpec,validateFiles,canonicalLedger,classifyLedger,verifyPostflight} from './prod-migration-wave-tr39.mjs';
const names=fs.readdirSync(new URL('../migrations/',import.meta.url));
test('all waves have bounded target sets and two exact ledger states',()=>{
 for(const wave of availableWaves){
  const before=canonicalLedger(wave,names),after=canonicalLedger(wave,names,{complete:true});
  assert.ok(validateFiles(wave,names).length>=2);
  assert.equal(classifyLedger(wave,[{results:before}],names).state,'READY');
  assert.equal(classifyLedger(wave,[{results:after}],names).state,'ALREADY_COMPLETE');
  assert.equal(verifyPostflight(wave,[{results:after}],names).state,'PASS');
  assert.throws(()=>classifyLedger(wave,[{results:after.slice(0,-1)}],names),/neither exact baseline/);
 }
});

test('ledger rejects partial, unknown and out-of-order migration rows',()=>{
 for(const wave of availableWaves){
   const rows=canonicalLedger(wave,names,{complete:true});
   const cases=[
     rows.slice(0,-1),
     [...rows,{id:rows.length+1,name:'9999_unknown.sql'}],
     rows.map((r,i)=>i===0?{...r,id:10}:r),
     rows.map((r,i)=>i===rows.length-1?{...r,name:'different.sql'}:r)
   ];
   for(const bad of cases)
     assert.throws(()=>classifyLedger(wave,[{results:bad}],names),/neither exact baseline/);
 }
});
test('rejects missing or extra migration SQL in each wave',()=>{
 for(const wave of availableWaves){
   const selected=validateFiles(wave,names);
   assert.throws(()=>validateFiles(wave,selected.slice(1),true),/drift/);
   assert.throws(()=>validateFiles(wave,[...selected,'0999_extra.sql'],true),/drift/);
 }
});

test('schema verifier fails closed on missing table, recreated guard or reintroduced old trigger',async()=>{
 const {readExpectedObjects,verifySchema,schemaQuery}=await import('./prod-migration-wave-tr39.mjs');
 for(const wave of availableWaves){
   const {required,removed,alterColumns}=readExpectedObjects(wave,'migrations');
   const rows=[...required].map(([name,spec])=>({name,type:spec.type,sql:'CREATE '+(spec.unique?'UNIQUE ':'')+spec.type+' '+name}));
   for(const [name,cols] of alterColumns){
     const row=rows.find(x=>x.name===name);
     if(row)row.sql+=' '+cols.join(' ');
     else rows.push({name,type:'table',sql:'CREATE TABLE '+name+' '+cols.join(' ')});
   }
   if(wave==='0114-0123'){
     for(const name of ['subscription_product_plan_pair_insert_guard','subscription_product_plan_pair_update_guard','subscription_product_plan_contract_insert_guard','subscription_product_plan_contract_update_guard'])
       if(!rows.some(x=>x.name===name))rows.push({name,type:'trigger',sql:'CREATE TRIGGER '+name});
   }
   if(wave==='0124-0133'){
     for(const name of ['payroll_settlement_adjustment_snapshot_guard','payroll_settlement_extra_decision_snapshot_guard'])
       if(!rows.some(x=>x.name===name))rows.push({name,type:'trigger',sql:'CREATE TRIGGER '+name});
   }
   assert.equal(verifySchema(wave,[{results:rows}],'migrations').state,'PASS');
   assert.throws(()=>verifySchema(wave,[{results:rows.slice(1)}],'migrations'));
   for(const name of removed)assert.throws(()=>verifySchema(wave,[{results:[...rows,{name,type:'trigger',sql:'CREATE TRIGGER '+name}]}],'migrations'),/Dropped trigger|Retired timekeeping/);
   for(const r of rows)assert.ok(schemaQuery(wave,'migrations').includes("'"+r.name+"'"));
 }
});

test('production workflows keep founder authority, shared serial release lock and no push dispatcher',()=>{
 for(const wave of availableWaves){
   const source=fs.readFileSync(new URL('../.github/workflows/core-production-migrations-'+wave+'.yml',import.meta.url),'utf8');
   assert.ok(source.includes('types: [opened]'));
   assert.ok(source.includes('GITHUB_RUN_ATTEMPT'));
   assert.ok(source.includes('pino-core-production'));
   assert.ok(source.includes('CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN'));
   assert.ok(source.includes('assert-live-issue-authority.sh'));
   assert.ok(source.includes('PRAGMA foreign_key_check'));
   assert.ok(source.includes('prod-migration-wave-tr39.mjs '+wave+' preflight-ledger'));
   assert.ok(source.includes('prod-migration-wave-tr39.mjs '+wave+' postflight-schema'));
   assert.ok(source.includes('--env production --remote'));
   assert.ok(!source.includes('workflow_dispatch'));
 }
});
test('release contract checks each wave at gate and immediate predeploy',async()=>{
 const source=fs.readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
 const {CORE_PRODUCTION_MIGRATION_WORKFLOWS}=await import('./production-authority/release-request.mjs');
 const migrate=fs.readFileSync(new URL('./production-authority/migration-authority.mjs',import.meta.url),'utf8');
 for(const wave of availableWaves){
  const name='core-production-migrations-'+wave+'.yml';
  assert.ok(CORE_PRODUCTION_MIGRATION_WORKFLOWS.includes(name));
  assert.equal(source.split(name).length,4);
  assert.ok(migrate.includes("'"+name+"'"));
 }
});

test('each production migration receipt names its own ledger head, not inherited 0113',()=>{
 for(const wave of availableWaves){
   const after=String(waveSpec(wave).after).padStart(4,'0');
   const source=fs.readFileSync(new URL('../.github/workflows/core-production-migrations-'+wave+'.yml',import.meta.url),'utf8');
   assert.ok(source.includes('Final ledger head: exact '+after+' wave completion'));
   assert.ok(source.includes('Postflight exact '+after+' wave invariants'));
   assert.ok(!source.includes('exact 0105 baseline nor exact 0113 wave completion'));
 }
});

test('PAP-835 Production D1 schema receipt stays read-only and serial with D1 mutation',()=>{
 const source=fs.readFileSync(new URL('../.github/workflows/core-production-d1-0101-readonly.yml',import.meta.url),'utf8');
 assert.match(source,/workflow_dispatch:/);
 assert.match(source,/github.actor == 'vmtct'/);
 assert.match(source,/group: pino-core-production/);
 assert.match(source,/SELECT id,name,applied_at FROM d1_migrations/);
 assert.match(source,/sqlite_master/);
 assert.match(source,/PRAGMA foreign_key_check/);
 assert.doesNotMatch(source,/d1 migrations apply|d1 execute.*--file|wrangler deploy|versions deploy|UPDATE\s+[a-z]|DELETE\s+FROM|INSERT\s+INTO/);
});
