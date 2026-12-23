import {test} from "node:test";
import assert from "node:assert/strict";
import {gardenConstellation as level,planGardenFormation as plan,gardenCycleExpert as at} from "../src/modules/pinoria/application/pinoria-garden-expert.ts";

const owned=["a","b"].map(id=>({id,revision:1,duplicateCredits:3,levelCosts:[1,2]}));
const initial=[{lane:1,expertId:"a"},{lane:2,expertId:"b"}];
const first=plan(null,0,100,[1,2],owned,initial);

test("constellation uses configured costs, preserves surplus and accepts no levels",()=>{
 assert.deepEqual(level(2,[1,2,3]),{level:1,remaining:1,nextCost:2});
 assert.deepEqual(level(9,[1,2,3]),{level:3,remaining:3,nextCost:null});
 assert.deepEqual(level(4,[]),{level:0,remaining:4,nextCost:null});
 for(const bad of [-1,1.5,NaN,Infinity,2**53])assert.throws(()=>level(bad,[1]));
 for(const bad of [0,-1,1.5,NaN])assert.throws(()=>level(0,[5,bad]));
});

test("formation denies stale, locked, out of bounds, duplicate lane, duplicate identity and unowned",()=>{
 const change=rows=>plan(first,1,101,[1,2],owned,rows);
 for(const lane of [0,3,5,1.5])assert.throws(()=>change([{lane,expertId:"a"}]));
 for(const row of [{lane:2,expertId:"a"},{lane:1,expertId:"b"},{lane:2,expertId:"other"}])
  assert.throws(()=>change([initial[0],row]));
 assert.throws(()=>plan(first,0,101,[1,2],owned,[]));
 assert.throws(()=>plan(first,1,99,[1,2],owned,[]));
 assert.throws(()=>plan(first,1,101,[1,2],owned.concat(owned),[]));
});

test("swap, upgrade and removal affect only prospective cycles including exact boundary",()=>{
 const upgraded=owned.map(x=>({...x,revision:2,levelCosts:[1,2,2],duplicateCredits:5}));
 const second=plan(first,1,200,[1,2],upgraded,[{lane:2,expertId:"a"},{lane:1,expertId:"b"}]);
 const third=plan(second,2,300,[1,2],upgraded,[]);
 const history=[first,second,third];
 assert.equal(at(history,1,99),null);
 assert.deepEqual(at(history,1,199),{lane:1,expertId:"a",expertRevision:1,level:2});
 assert.deepEqual(at(history,1,200),{lane:1,expertId:"b",expertRevision:2,level:3});
 assert.equal(at(history,2,200).expertId,"a");
 assert.equal(at(history,1,300),null);
 assert.throws(()=>at([second,first],1,200));
 assert.throws(()=>{first.lanes[0].level=9;});
});
