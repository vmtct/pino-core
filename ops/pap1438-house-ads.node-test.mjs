import test from 'node:test';
import assert from 'node:assert/strict';
import {selectHouseAd} from '../src/modules/pinoria/domain/house-ads.ts';
const centerId='019b56ca-b59a-7000-8000-000000000001',policyRef='tvp2-house-ambient-'+centerId;
const target={selectedCenterId:centerId,policyRef,type:'Ambient Welcome'};
const at=Date.parse('2026-12-27T17:00:00+07:00');
const media={id:'art',mime:'image/png',bytes:2048,seconds:15,approved:true};
const c={id:'c1',centerId,policyRef,revision:1,active:true,startMs:at,endMs:at+86400000,priority:5,
  gapMinutes:5,hourlyLimit:12,dailyLimit:20,weekdays:[0,1],windows:[[1020,1140]],exclusions:[],media:[media]};
const receipt={centerId,policyRef,playId:'p1',campaignId:'c1',creativeId:'art',startedMs:at,outcome:'interrupted'};
const pick=(patch={},minutes=0,logs=[])=>selectHouseAd(target,at+minutes*60000,[{...c,...patch}],logs);
for(const [name,patch] of Object.entries({center:{centerId:'other'},instance:{policyRef:'simulated'},paused:{active:false},
  weekday:{weekdays:[1]},holiday:{exclusions:['2026-12-27']},window:{windows:[[0,1020]]},inverted:{windows:[[30,15]]},
  future:{startMs:at+1},expired:{endMs:at},short:{endMs:at+14000},unapproved:{media:[{...media,approved:false}]},
  unsupported:{media:[{...media,mime:'text/html'}]},oversize:{media:[{...media,bytes:20000001}]},cap:{dailyLimit:0}})){
  test(name,()=>assert.equal(pick(patch),null));
}
test('masked response',()=>assert.deepEqual(pick(),{campaignId:'c1',revision:1,creativeId:'art',mime:'image/png',seconds:15,expiresAtMs:at+60000}));
test('no cross-center replay',()=>assert.equal(selectHouseAd({...target,selectedCenterId:'other'},at,[c],[]),null));
test('interrupt and reconnect',()=>{assert.equal(pick({},4,[receipt]),null);assert.ok(pick({},5,[receipt]))});
test('hour cap',()=>{assert.equal(pick({hourlyLimit:1},59,[receipt]),null);assert.ok(pick({hourlyLimit:1},60,[receipt]))});
test('day cap',()=>{assert.equal(pick({dailyLimit:1},61,[receipt]),null);assert.ok(pick({dailyLimit:1,windows:[]},420,[receipt]))});
test('duplicate receipt',()=>assert.ok(pick({dailyLimit:2},6,[receipt,receipt])));
test('conflicting receipt',()=>assert.equal(pick({},6,[receipt,{...receipt,creativeId:'other'}]),null));
test('rotate',()=>assert.equal(pick({media:[media,{...media,id:'video',mime:'video/mp4'}]},5,[receipt]).creativeId,'video'));
test('priority',()=>assert.equal(selectHouseAd(target,at,[c,{...c,priority:6,id:'high'}],[]).campaignId,'high'));
