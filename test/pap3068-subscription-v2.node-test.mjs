import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteV2,evaluateV2,lastServiceDay,sessionOptions,monthOptions} from '../src/modules/membership/domain/subscription-v2.ts';
const sale={version:2,purchasedSessions:24,validityMonths:3,startsOn:'2026-10-20',approvedExtensionDays:0};
const events=Array.from({length:24},(_,i)=>({on:'2026-11-'+String(i+1).padStart(2,'0'),occurrenceId:String(i),kind:'TAUGHT'}));
for(const purchasedSessions of sessionOptions)for(const validityMonths of monthOptions){
 test('plan '+purchasedSessions+'/'+validityMonths,()=>{
  const p={purchasedSessions,validityMonths,enabled:true,priceVnd:1000};
  assert.equal(quoteV2(p).label,purchasedSessions+' buổi học trong '+validityMonths+' tháng');
  assert.throws(()=>quoteV2({...p,enabled:false}));
  assert.throws(()=>quoteV2({...p,priceVnd:0}));
 });
}
test('no implicit legacy migration',()=>{
 assert.throws(()=>lastServiceDay({...sale,version:1}));
 assert.throws(()=>lastServiceDay({...sale,validityMonths:4}));
 assert.throws(()=>lastServiceDay({...sale,purchasedSessions:25}));
 assert.throws(()=>lastServiceDay({...sale,startsOn:'2026-02-29'}));
});
test('calendar boundaries and extension',()=>{
 assert.equal(lastServiceDay(sale),'2027-01-19');
 assert.equal(lastServiceDay({...sale,validityMonths:9,purchasedSessions:72}),'2027-07-19');
 assert.equal(lastServiceDay({...sale,startsOn:'2027-11-30'}),'2028-02-29');
 assert.equal(lastServiceDay({...sale,startsOn:'2026-11-30'}),'2027-02-28');
 assert.equal(lastServiceDay({...sale,approvedExtensionDays:12}),'2027-01-31');
 assert.throws(()=>lastServiceDay({...sale,approvedExtensionDays:-1}));
});
test('expiry leaves no spendable sessions',()=>{
 const e=events.slice(0,20);
 assert.equal(evaluateV2(sale,'2027-01-19',e).available,4);
 const s=evaluateV2(sale,'2027-01-20',e);
 assert.equal(s.expiredUnused,4);assert.equal(s.available,0);assert.equal(s.status,'EXPIRED');
 assert.equal(evaluateV2(sale,'2026-10-19',e).mayAttend,false);
});
test('earliest boundary wins even on replay after expiry',()=>{
 const r=evaluateV2(sale,'2027-03-01',[...events].reverse());
 assert.equal(r.completedOn,'2026-11-24');assert.equal(r.status,'SESSIONS_EXHAUSTED');
 assert.equal(evaluateV2(sale,'2026-11-23',events).available,1);
 const last=events.slice(0,23);
 assert.equal(evaluateV2(sale,'2027-01-20',[...last,{...events[23],on:'2027-01-19'}]).status,'SESSIONS_EXHAUSTED');
 assert.equal(evaluateV2(sale,'2027-01-20',[...last,{...events[23],on:'2027-01-20'}]).status,'EXPIRED');
});
test('same occurrence only once and excess surfaced',()=>{
 const policy={...events[0],kind:'POLICY_CHARGE',on:'2026-10-28'};
 assert.equal(evaluateV2(sale,'2026-12-01',[events[0],policy,policy]).used,1);
 assert.equal(evaluateV2(sale,'2026-12-01',[...events,{...policy,occurrenceId:'extra'}]).excess,1);
 assert.throws(()=>evaluateV2(sale,'2026-12-01',[{...policy,kind:'REGISTERED'}]));
});

test('Full Year: only the 96th distinct charge exhausts the plan',()=>{
 const plan={...sale,purchasedSessions:96,validityMonths:12};
 const history=Array.from({length:96},(_,i)=>({kind:'TAUGHT',occurrenceId:String(i),on:new Date(Date.UTC(2026,9,20+i)).toISOString().slice(0,10)}));
 assert.equal(lastServiceDay(plan),'2027-10-19');
 const partial=history.slice(0,95);
 assert.equal(evaluateV2(plan,'2027-02-01',[...partial,history[0]]).available,1);
 assert.equal(evaluateV2(plan,'2027-02-01',history).status,'SESSIONS_EXHAUSTED');
 assert.equal(evaluateV2(plan,'2027-10-20',partial).status,'EXPIRED');
});
