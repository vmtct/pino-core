import {test} from "node:test";
import assert from "node:assert/strict";
import {planGardenMutation as plan,gardenCycleMutations as at} from "../src/modules/pinoria/application/pinoria-garden-mutation.ts";
const policy={revision:1,plant:2,crop:1,combined:3};
const target={plantId:"p1",family:"apple",scope:"plant"};
const rule=(id,group,priority,excludes=[])=>({id,group,priority,excludes,enabled:true,revision:1,families:["apple"],scopes:["plant","crop"]});
const rules=[rule("giant","size",1),rule("tiny","size",1),rule("gold",null,3),rule("ice",null,2,["fire"]),rule("fire",null,2)];
const change=(ids,t=target,effectiveAt=100)=>({target:t,effectiveAt,actorId:"manager",receipt:"r"+effectiveAt,desired:ids.map(id=>({id,revision:1}))});
const fruit={...target,scope:"crop",cycle:2};
const make=(ids,t,when)=>plan(change(ids,t,when),rules,policy,100,1);
test("plant persists, crop is cycle-specific, clear is prospective and order is deterministic",()=>{
 const p=make(["giant","gold"]),c=make(["ice"],fruit,120),clear=make([],target,130);
 const log=[p,c,clear];
 assert.deepEqual(at(log,"p1",2,99).entries,[]);
 assert.deepEqual(at(log,"p1",2,120).entries.map(x=>x.id),["gold","ice","giant"]);
 assert.deepEqual(at(log,"p1",3,120).receipts,["r100"]);
 assert.deepEqual(at(log,"p1",3,130).entries,[]);
 assert.deepEqual(at(log,"p2",2,120).entries,[]);
 assert.throws(()=>p.entries.pop());
});
test("reject incompatible, expired, stale, duplicate and over-cap selections",()=>{
 for(const ids of [["unknown"],["giant","giant"],["giant","tiny"],["fire","ice"],["giant","gold","ice"]])assert.throws(()=>make(ids));
 assert.throws(()=>make(["gold","ice"],fruit));
 assert.throws(()=>make(["gold"],{...fruit,cycle:1}));
 assert.throws(()=>make(["gold"],{...target,family:"pear"}));
 assert.throws(()=>make(["gold"],target,99));
 for(const patch of [{revision:2},{enabled:false},{scopes:["crop"]}])
  assert.throws(()=>plan(change(["gold"]),[{...rules[2],...patch}],policy,100,1));
});
test("cross-target conflicts and combined cap rejected without silently dropping grants",()=>{
 assert.throws(()=>at([make(["fire"]),make(["ice"],fruit)],"p1",2,120));
 const capped=plan(change(["gold"],fruit),rules,{...policy,combined:1},100,1);
 assert.throws(()=>at([make(["giant"]),capped],"p1",2,120));
});
