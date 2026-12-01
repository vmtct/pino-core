import assert from "node:assert/strict";
import test from "node:test";
import { assertChecklistBridgeSupplier, assertChecklistTeamCutoverMetadata } from "./pap2484-checklist-cutover-preflight.mjs";

const coreExpected = {sourceSha:"a".repeat(40),runId:"123",versionId:"11111111-1111-4111-8111-111111111111"};
const teamExpected = {sourceSha:"b".repeat(40),runId:"456",versionId:"22222222-2222-4222-8222-222222222222"};
const text = (name,value) => ({name,type:"plain_text",text:value});
const service = (name,entrypoint) => ({name,type:"service",service:"pino-core-staging",entrypoint});
function evidence(expected,prefix,bindings) {
  return {deployments:{success:true,result:{deployments:[{
    annotations:{"workers/message":`${prefix} sha=${expected.sourceSha} run=${expected.runId}`},
    versions:[{version_id:expected.versionId,percentage:100}]
  }]}},version:{success:true,result:{id:expected.versionId,resources:{bindings}}}};
}
function fixture() {
  return {
    core:evidence(coreExpected,"staging",[text("APP_ENV","staging"),
      {name:"DB",type:"d1",id:"a1eb92f1-66b8-4f03-a01b-73dfec1480f4"},
      {name:"STAFF_PASSWORD_PEPPER",type:"secret_text"}]),
    team:evidence(teamExpected,"team-cd-guarded staging",[
      text("APP_ENV","staging"),text("BO_UI_ONLY","enabled"),
      text("CHECKLIST_M3_RUNTIME","enabled"),text("CHECKLIST_M1_REVIEW","disabled"),
      text("CHECKLIST_M3_CORE_VERSION_ID",coreExpected.versionId),
      service("PINO_HO_CHECKLIST_CORE","HoChecklistControlPlane"),
      service("PINO_BO_CORE","BoAccessControlPlane"),
      service("PINO_TOS_LEARNING_CORE","TosLearningControlPlane")])
  };
}
const bindings = e => e.version.result.resources.bindings;
const active = e => e.deployments.result.deployments[0];
const get = (e,name) => bindings(e).find(b => b.name === name);
const check = f => assertChecklistTeamCutoverMetadata(f.core,coreExpected,f.team,teamExpected);
test("exact fresh-shaped serving metadata; no auth or write claim; no mutation",()=>{
  const f=fixture(),before=structuredClone(f);
  assert.equal(assertChecklistBridgeSupplier(f.core,coreExpected),coreExpected.versionId);
  assert.deepEqual(check(f),{coreVersionId:coreExpected.versionId,teamVersionId:teamExpected.versionId,
    state:"BRIDGE_METADATA_VERIFIED",authorization:"NOT_EVALUATED"});
  assert.deepEqual(f,before);
  bindings(f.core).push(text("CLASS_OPENING_CHECKLIST_MODE","BRIDGE"));
  assert.equal(check(f).state,"BRIDGE_METADATA_VERIFIED");
});
const bad = [
  ["provider failure", f=>f.core.deployments.success=false],
  ["old Core source/run", f=>active(f.core).annotations["workers/message"]="stale"],
  ["old Team source/run", f=>active(f.team).annotations["workers/message"]="stale"],
  ["split Core traffic", f=>active(f.core).versions.push({version_id:teamExpected.versionId,percentage:1})],
  ["partial Team traffic", f=>active(f.team).versions[0].percentage=99],
  ["wrong active Core version", f=>active(f.core).versions[0].version_id=teamExpected.versionId],
  ["stale Team version metadata", f=>f.team.version.result.id=coreExpected.versionId],
  ["duplicate binding", f=>bindings(f.team).push(text("APP_ENV","staging"))],
  ["production Core", f=>get(f.core,"APP_ENV").text="production"],
  ["foreign D1", f=>get(f.core,"DB").id=teamExpected.versionId],
  ["invalid mode", f=>bindings(f.core).push(text("CLASS_OPENING_CHECKLIST_MODE","HOLD"))],
  ["already active mode", f=>bindings(f.core).push(text("CLASS_OPENING_CHECKLIST_MODE","CHECKLIST_V1"))],
  ["test auth flag", f=>bindings(f.core).push(text("AUTH_TEST","true"))],
  ["Team dormant", f=>get(f.team,"CHECKLIST_M3_RUNTIME").text="disabled"],
  ["mock still enabled", f=>get(f.team,"CHECKLIST_M1_REVIEW").text="enabled"],
  ["supplier pin drift", f=>get(f.team,"CHECKLIST_M3_CORE_VERSION_ID").text=teamExpected.versionId],
  ["missing HO RPC", f=>f.team.version.result.resources.bindings=bindings(f.team).filter(b=>b.name!=="PINO_HO_CHECKLIST_CORE")],
  ["wrong BO entrypoint", f=>get(f.team,"PINO_BO_CORE").entrypoint="HoChecklistControlPlane"],
  ["foreign TOS service", f=>get(f.team,"PINO_TOS_LEARNING_CORE").service="pino-core-production"],
  ["unsafe new ingress binding", f=>bindings(f.team).push(text("AUTH_BYPASS","true"))],
  ["foreign extra service", f=>bindings(f.team).push({...service("EXTRA","Something"),service:"pino-core-production"})]
];
for (const [name,mutate] of bad) test(`rejects ${name}`,()=>{const f=fixture();mutate(f);assert.throws(()=>check(f));});
test("invalid expected metadata is rejected",()=>{const f=fixture();assert.throws(()=>assertChecklistBridgeSupplier(f.core,{...coreExpected,sourceSha:"latest"}));});
