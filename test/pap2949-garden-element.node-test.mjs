import assert from "node:assert/strict";
import {test} from "node:test";
import {projectGardenElements as project} from "../src/modules/pinoria/application/pinoria-garden-element.ts";
const source={expert:"WATER",plant:"WATER",weather:"ICE",encounter:null};
const base={id:"a",revision:1,enabled:true,start:10,end:30,channel:"ABILITY",match:{expert:"WATER"},priority:1,
 conflictGroup:"main",effect:"YIELD_UNITS",amount:2,cap:3};
const resonance={...base,id:"b",channel:"RESONANCE",match:{expert:"WATER",plant:"WATER"},conflictGroup:"bonus"};
const reaction={...base,id:"c",channel:"REACTION",match:{plant:"WATER",weather:"ICE"},priority:2,conflictGroup:"ice",
 effect:"MUTATION",target:"frost",amount:1,cap:1};
test("exact typed sources and half-open cutoff with disabled rules",()=>{
 for(const at of [9,30])assert.deepEqual(project(source,at,[base]).effects,[]);
 assert.equal(project(source,10,[base]).effects.length,1);
 assert.deepEqual(project({...source,weather:null,expert:null},10,[base,resonance,reaction]).effects,[]);
 assert.deepEqual(project(source,10,[{...base,enabled:false}]).effects,[]);
 assert.deepEqual(project(source,10,[{...reaction,match:{encounter:"ICE",plant:"WATER"}}]).effects,[]);
});
test("bounded primary and secondary, independent of order, stable tie break and conflict fallback",()=>{
 const one=project(source,12,[base,resonance,reaction]);
 assert.deepEqual(one,project(source,12,[reaction,resonance,base]));
 assert.deepEqual(one.effects.map(r=>r.ruleId),["a","c"]);
 assert.throws(()=>{one.effects[0].amount=100;});
 for(const override of [{priority:1},{conflictGroup:"main"}]){
  const p=project(source,12,[{...reaction,...override},resonance,base]);
  assert.deepEqual(p.effects.map(r=>[r.ruleId,r.amount]),[["a",2],["b",1]]);
 }
});
test("invalid source, duplicate rule revision, unsupported effect, unbounded input rejected",()=>{
 assert.throws(()=>project({...source,plant:"MOON"},12,[base]));
 assert.throws(()=>project(source,12,[base,{...base,revision:2}]));
 for(const change of [{match:{}},{match:{expert:"WATER",other:"ICE"}},{amount:Infinity},{cap:0},{effect:"PLS"},{end:10}]){
  assert.throws(()=>project(source,12,[{...base,...change}]));
 }
 assert.throws(()=>project(source,12,[{...reaction,match:resonance.match}]));
});
