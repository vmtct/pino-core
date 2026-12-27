import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewHistory} from '../ops/pap3087-history-preview.mjs';
const today='2026-12-27';
const ids=['a'.repeat(32),'b'.repeat(32)];
function fixture(){
 const rows=ids.map((id,i)=>({id,students:['s'],parents:[['p']],flags:[],subs:[],amt:100+i,
  date:'2025-06-01',plans:['12 weeks'],proposal:{start:'2025-06-01',end:'2025-08-31',sessions:24,months:3}}));
 const state={version:1,items:Object.fromEntries(ids.map(id=>[id,{choice:'accept',scope:'HISTORY_ONLY'}]))};
 return {rows,state};
}
test('overlapping history preserves every receipt without assuming cash',()=>{
 const a=previewHistory(fixture(),today);
 assert.equal(a.total,201);
 assert.equal(a.bills.length,2);
 assert.equal(a.bills[0].receipts[0].method,null);
 assert.deepEqual(a.bills[0].issues,['UNKNOWN_METHOD','UNSPECIFIED_PROGRAM']);
});
test('one grouped bill preserves amounts and distinct dates, requires dates for service',()=>{
 const f=fixture();
 f.rows[1].date='2025-06-08';
 for(const id of ids) f.state.items[id]={choice:'approved',groupId:ids[0],sourceIds:ids,total:201,
   students:['s'],product:'camp',months:2,sessions:35,paymentCount:2};
 const a=previewHistory(f,today);
 assert.equal(a.bills.length,1);
 assert.deepEqual(a.bills[0].receipts.map(r=>r.day),['2025-06-01','2025-06-08']);
 assert(a.bills[0].issues.includes('CONTRACT_DATES'));
 f.state.items[ids[1]].total=200;
 assert.throws(()=>previewHistory(f,today));
});
test('reject replay, duplicate sources, active service and non-historical intent',()=>{
 const f=fixture();
 assert.throws(()=>previewHistory(f,today,new Set(ids)));
 assert.throws(()=>previewHistory({...f,rows:[f.rows[0],f.rows[0]]},today));
 assert.throws(()=>previewHistory(f,'2025-07-01'));
 f.state.items[ids[0]].scope='ACTIVE';
 assert.throws(()=>previewHistory(f,today));
});