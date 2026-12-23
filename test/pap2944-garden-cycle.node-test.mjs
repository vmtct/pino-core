import {test} from "node:test";
import assert from "node:assert/strict";
import {projectGardenCycles as project} from "../src/modules/pinoria/application/pinoria-garden-cycle.ts";
const phase={firstDueAt:100,intervalMs:20,maxCycles:3,nextPhaseKey:"ANCIENT"};
test("first and last boundaries are inclusive",()=>{
 assert.equal(project(phase,0,99).due,0);
 assert.equal(project(phase,0,100).due,1);
 assert.equal(project(phase,1,139).nextDueAt,140);
 assert.deepEqual(project(phase,1,140),{completed:3,due:2,firstUnpaid:2,nextDueAt:null,transition:{phaseKey:"ANCIENT",effectiveAt:140}});
});
test("absence caps at final cycle, replay has no unpaid cycles",()=>{
 assert.equal(project(phase,0,9999).due,3);
 assert.equal(project(phase,3,9999).due,0);
 assert.equal(project({...phase,maxCycles:1},0,100).transition.effectiveAt,100);
});
test("stale and invalid phase rejected",()=>{
 assert.throws(()=>project(phase,2,100));
 for(const intervalMs of [0,-1,1.5,Number.MAX_SAFE_INTEGER]) assert.throws(()=>project({...phase,intervalMs},0,100));
});
