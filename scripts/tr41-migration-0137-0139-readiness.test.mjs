import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {canonicalLedger} from './prod-migration-wave-tr39.mjs';
import {assessMigrationWave,TR41_FILES} from './tr41-migration-0137-0139-readiness.mjs';
const names=fs.readdirSync(new URL('../migrations/',import.meta.url));
const before=canonicalLedger('0135-0136',names,{complete:true});
const after=before.concat(TR41_FILES.map((name,i)=>({id:before.length+i+1,name})));
test('0136 serving baseline is held until durable backup proven',()=>{
 const r=assessMigrationWave({fileNames:names,ledgerRows:[{results:before}]});
 assert.equal(r.state,'READY'); assert.deepEqual(r.failures,['DURABLE_BACKUP_UNVERIFIED']);
});
test('explicit backup receipt allows static preflight only, not release',()=>{
 const r=assessMigrationWave({fileNames:names,ledgerRows:[{results:before}],backupVerified:true});
 assert.equal(r.status,'STATIC_READY_NOT_PRODUCTION_AUTHORIZED');
});
test('partial, reordered, malformed ledger all fail closed',()=>{
 for(const ledgerRows of [after.slice(0,-1),[...before,after.at(-1)],after.map((row,i)=>i===0?{...row,id:999}:row)]){
  const r=assessMigrationWave({fileNames:names,ledgerRows:[{results:ledgerRows}],backupVerified:true});
  assert.ok(r.failures.includes('LEDGER_UNEXPECTED_OR_PARTIAL'));
 }
});
test('unexpected 0140 and missing source files fail closed',()=>{
 const r=assessMigrationWave({fileNames:[...names,'0140_rogue.sql'],ledgerRows:[{results:before}],backupVerified:true});
 assert.ok(r.failures.includes('MIGRATION_SOURCE_DRIFT'));
 const missing=assessMigrationWave({fileNames:names.filter(x=>x!==TR41_FILES[0]),ledgerRows:[{results:before}],backupVerified:true});
 assert.ok(missing.failures.includes('MIGRATION_SOURCE_DRIFT'));
});