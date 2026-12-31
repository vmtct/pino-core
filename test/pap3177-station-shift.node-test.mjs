import {test} from "node:test";
import assert from "node:assert/strict";
import {evaluateStationChecklist,planStationTransition,validateStationChecklist} from "../src/modules/workforce/domain/station-shift.ts";
const scope={centerId:"center-1",shiftTemplateId:"shift-1",workDate:"2026-12-30"};
const now="2026-12-30T10:00:00.000Z", later="2026-12-30T14:00:00.000Z";
const actor={userId:"user-1",staffId:"staff-1",sessionId:"session-1",responsibilityId:"lead-1",scope,activeLeader:true,openSession:true};
const facts=[["ALL_DUE_CLASSES_OPEN","OPEN"],["ALL_ASSIGNED_STAFF_CHECKED_IN","OPEN"],["ALL_CLASSES_CLOSED","CLOSE"],["ALL_LEARNERS_CHECKED_OUT","CLOSE"],["OTHER_STAFF_CHECKED_OUT","CLOSE"]];
const config={id:"config-1",version:1,shiftTemplateId:scope.shiftTemplateId,items:[
  ...facts.map(([factKey,phase])=>({id:factKey,label:factKey,kind:"FACT",factKey,phase})),
  {id:"UNIFORM",label:"Uniform",phase:"OPEN",kind:"ATTESTATION"},
  {id:"LOCK_DOOR",label:"Secure doors",phase:"CLOSE",kind:"ATTESTATION"}
]};
const obs=(at=now,patch={})=>({scope,observedAt:at,facts:facts.map(([key])=>({key,status:"AVAILABLE",total:3,satisfied:3,...patch[key]}))});
const pending={scope,status:"PENDING_OPEN",version:0};
const openInput=(patch={})=>({current:pending,phase:"OPEN",actor,now,activeConfig:config,expectedStateVersion:0,expectedConfigId:config.id,expectedConfigVersion:1,observation:obs(),checkedItemIds:["UNIFORM"],...patch});
const open=()=>planStationTransition(openInput());
const closeInput=(patch={})=>({current:open().next,phase:"CLOSE",actor,now:later,expectedStateVersion:1,expectedConfigId:config.id,expectedConfigVersion:1,observation:obs(later),checkedItemIds:["LOCK_DOOR"],...patch});
const rejects=(fn,code)=>assert.throws(fn,e=>e.code===code);
test("opens from pending using server facts, saves configuration snapshot and actor receipt",()=>{
  const {next,receipt}=open();
  assert.equal(next.status,"OPEN");assert.equal(next.version,1);assert.equal(next.openedAt,now);
  assert.deepEqual(next.config,config);assert.notEqual(next.config,config);assert.notEqual(next.config.items,config.items);
  assert.equal(receipt.actor.responsibilityId,actor.responsibilityId);assert.equal(receipt.phase,"OPEN");assert.equal(receipt.checks.length,3);
});
test("close uses frozen config rather than newly published active config",()=>{
  const {next,receipt}=planStationTransition(closeInput({activeConfig:{...config,version:9}}));
  assert.equal(next.status,"CLOSED");assert.equal(next.version,2);assert.equal(next.config.version,1);assert.equal(next.closedAt,later);
  assert.equal(receipt.phase,"CLOSE");assert.equal(receipt.checks.length,4);
});
test("unresolved due classes block opening with specific counts",()=>{
  assert.throws(()=>planStationTransition(openInput({observation:obs(now,{ALL_DUE_CLASSES_OPEN:{satisfied:2}})})),e=>e.code==="CHECKLIST_NOT_READY"&&e.checks.some(c=>c.itemId==="ALL_DUE_CLASSES_OPEN"&&c.status==="PENDING"&&c.satisfied===2));
});
test("assigned staff must be checked in",()=>rejects(()=>planStationTransition(openInput({observation:obs(now,{ALL_ASSIGNED_STAFF_CHECKED_IN:{satisfied:0}})})),"CHECKLIST_NOT_READY"));
test("uniform requires actual manual attestation",()=>rejects(()=>planStationTransition(openInput({checkedItemIds:[]})),"CHECKLIST_NOT_READY"));
test("client cannot override a server-derived fact",()=>rejects(()=>planStationTransition(openInput({checkedItemIds:["UNIFORM","ALL_DUE_CLASSES_OPEN"]})),"INVALID_MANUAL_ANSWERS"));
test("duplicate manual answers rejected",()=>rejects(()=>planStationTransition(openInput({checkedItemIds:["UNIFORM","UNIFORM"]})),"INVALID_MANUAL_ANSWERS"));
for(const key of ["ALL_CLASSES_CLOSED","ALL_LEARNERS_CHECKED_OUT","OTHER_STAFF_CHECKED_OUT"]){
  test(key+" blocks closure when not satisfied",()=>rejects(()=>planStationTransition(closeInput({observation:obs(later,{[key]:{satisfied:2}})})),"CHECKLIST_NOT_READY"));
}
test("ambiguous learner shift attribution blocks close",()=>{
  assert.throws(()=>planStationTransition(closeInput({observation:obs(later,{ALL_LEARNERS_CHECKED_OUT:{status:"AMBIGUOUS"}})})),e=>e.code==="CHECKLIST_NOT_READY"&&e.checks.some(c=>c.itemId==="ALL_LEARNERS_CHECKED_OUT"&&c.status==="UNAVAILABLE"));
});
test("missing facts are unavailable, not an empty eligible set",()=>rejects(()=>planStationTransition(openInput({observation:{...obs(),facts:[]}})),"CHECKLIST_NOT_READY"));
test("explicit complete empty eligible set is valid",()=>assert.equal(planStationTransition(openInput({observation:obs(now,{ALL_DUE_CLASSES_OPEN:{total:0,satisfied:0}})})).next.status,"OPEN"));
for(const bad of [{total:-1,satisfied:0},{total:2,satisfied:3},{total:2.5,satisfied:2},{status:"UNAVAILABLE"}]){
  test("malformed/unavailable aggregate "+JSON.stringify(bad),()=>rejects(()=>planStationTransition(openInput({observation:obs(now,{ALL_DUE_CLASSES_OPEN:bad})})),"CHECKLIST_NOT_READY"));
}
test("duplicate fact source rejected",()=>rejects(()=>planStationTransition(openInput({observation:{...obs(),facts:[...obs().facts,obs().facts[0]]}})),"AMBIGUOUS_SOURCE_FACT"));
test("wrong center denied",()=>rejects(()=>planStationTransition(openInput({actor:{...actor,scope:{...scope,centerId:"center-2"}}})),"LEADER_CONTEXT_REQUIRED"));
test("wrong shift denied",()=>rejects(()=>planStationTransition(openInput({actor:{...actor,scope:{...scope,shiftTemplateId:"shift-2"}}})),"LEADER_CONTEXT_REQUIRED"));
test("wrong date denied",()=>rejects(()=>planStationTransition(openInput({actor:{...actor,scope:{...scope,workDate:"2026-12-31"}}})),"LEADER_CONTEXT_REQUIRED"));
test("non-leader denied",()=>rejects(()=>planStationTransition(openInput({actor:{...actor,activeLeader:false}})),"LEADER_CONTEXT_REQUIRED"));
test("closed personal session denied",()=>rejects(()=>planStationTransition(openInput({actor:{...actor,openSession:false}})),"LEADER_CONTEXT_REQUIRED"));
test("stale state rejected",()=>rejects(()=>planStationTransition(openInput({expectedStateVersion:1})),"STALE_STATE"));
test("stale config rejected",()=>rejects(()=>planStationTransition(openInput({expectedConfigVersion:2})),"STALE_CONFIG"));
test("missing configuration rejected",()=>rejects(()=>planStationTransition(openInput({activeConfig:undefined})),"CONFIG_UNAVAILABLE"));
test("wrong observation scope rejected",()=>rejects(()=>planStationTransition(openInput({observation:{...obs(),scope:{...scope,shiftTemplateId:"shift-2"}}})),"OBSERVATION_STALE_OR_WRONG_SCOPE"));
test("stale observation rejected",()=>rejects(()=>planStationTransition(openInput({observation:obs(later)})),"OBSERVATION_STALE_OR_WRONG_SCOPE"));
test("cannot reopen open state",()=>rejects(()=>planStationTransition(openInput({current:open().next,expectedStateVersion:1})),"INVALID_TRANSITION"));
test("cannot close pending station",()=>rejects(()=>planStationTransition(openInput({phase:"CLOSE"})),"INVALID_TRANSITION"));
test("cannot reopen closed station",()=>rejects(()=>planStationTransition(openInput({current:planStationTransition(closeInput()).next,expectedStateVersion:2})),"INVALID_TRANSITION"));
test("cannot close earlier than opening",()=>rejects(()=>planStationTransition(closeInput({now:"2026-12-30T09:59:00.000Z"})),"INVALID_TIME"));
test("missing mandatory source condition fails config publication",()=>rejects(()=>validateStationChecklist({...config,items:config.items.filter(x=>x.id!=="ALL_DUE_CLASSES_OPEN")},scope.shiftTemplateId),"CONFIG_REQUIRED_FACT_MISSING"));
test("wrong phase of fact is rejected",()=>rejects(()=>validateStationChecklist({...config,items:config.items.map(x=>x.id==="ALL_DUE_CLASSES_OPEN"?{...x,phase:"CLOSE"}:x)},scope.shiftTemplateId),"CONFIG_FACT_INVALID"));
test("uniform cannot be removed",()=>rejects(()=>validateStationChecklist({...config,items:config.items.filter(x=>x.id!=="UNIFORM")},scope.shiftTemplateId),"CONFIG_UNIFORM_MISSING"));
test("duplicate item rejected",()=>rejects(()=>validateStationChecklist({...config,items:[...config.items,config.items[0]]},scope.shiftTemplateId),"CONFIG_ITEM_INVALID"));
test("checklist read reports concise ordered status",()=>{
  const checks=evaluateStationChecklist({config,scope,phase:"OPEN",now,observation:obs(),checkedItemIds:[]});
  assert.deepEqual(checks.map(x=>x.status),["SATISFIED","SATISFIED","PENDING"]);
});
