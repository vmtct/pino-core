import test from 'node:test';
import assert from 'node:assert/strict';
import {contractEvidence} from './supplier-contracts.mjs';
const source='a'.repeat(40);
const rows=['src/checklist.ts','src/camera.ts','src/modules/workforce/timekeeping.ts','docs/other'].map(path=>({type:'blob',path,mode:'100644',sha:source}));
test('module contracts deterministic, complete and sensitive to shared code',()=>{
 const build=x=>contractEvidence(source,x).contracts;
 const a=build(rows);
 assert.deepEqual(a,build([...rows].reverse()));
 assert.deepEqual(a,build(rows.slice(0,3)));
 assert.throws(()=>build(rows.slice(1)));
 const b=build(rows.map((r,i)=>i===2?{...r,sha:'b'.repeat(40)}:r));
 for(const k of ['shared','dualCamera','shiftLead'])assert.notEqual(a[k],b[k]);
 assert.equal(a.checklist,b.checklist);
});
