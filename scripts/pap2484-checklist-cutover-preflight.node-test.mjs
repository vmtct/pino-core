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

import {readFileSync} from "node:fs";
import {assertChecklistStagingModeConfigTransition,readStagingMode} from "./pap2484-checklist-cutover-preflight.mjs";
const modeKey="CLASS_OPENING_CHECKLIST_MODE";
const tracked=()=>JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
function dormantBaseline(source){readStagingMode(source);const c=structuredClone(source);delete c.env.staging.vars[modeKey];return c;}
const baseline=()=>dormantBaseline(tracked());
const setMode=(source,mode)=>{const c=structuredClone(source);c.env.staging.vars[modeKey]=mode;return c;};
test("actual tracked config: precise Staging-only activation and explicit rollback",()=>{
  const before=baseline(),copy=structuredClone(before),active=setMode(before,"CHECKLIST_V1");
  assert.deepEqual(assertChecklistStagingModeConfigTransition(before,active,"BRIDGE","CHECKLIST_V1"),
    {from:"BRIDGE",to:"CHECKLIST_V1",environment:"staging",authorization:"NOT_EVALUATED"});
  for(const mode of ["BRIDGE","HOLD"]) assert.equal(assertChecklistStagingModeConfigTransition(active,setMode(active,mode),"CHECKLIST_V1",mode).to,mode);
  assert.deepEqual(before,copy);
});
test("explicit BRIDGE predecessor supported",()=>{const b=setMode(baseline(),"BRIDGE");assert.equal(assertChecklistStagingModeConfigTransition(b,setMode(b,"CHECKLIST_V1"),"BRIDGE","CHECKLIST_V1").to,"CHECKLIST_V1");});
test("omitted flag is not a rollback with keep_vars",()=>{const active=setMode(baseline(),"CHECKLIST_V1"),candidate=structuredClone(active);delete candidate.env.staging.vars[modeKey];assert.throws(()=>assertChecklistStagingModeConfigTransition(active,candidate,"CHECKLIST_V1","BRIDGE"));});
const badConfigs=[
  ["production activation",c=>c.env.production.vars[modeKey]="CHECKLIST_V1"],
  ["development activation",c=>c.vars[modeKey]="CHECKLIST_V1"],
  ["unexpected extra environment",c=>c.env.other={vars:{[modeKey]:"CHECKLIST_V1"}}],
  ["wrong Staging DB",c=>c.env.staging.d1_databases.find(b=>b.binding==="DB").database_id="00000000-0000-0000-0000-000000000000"],
  ["unrelated Staging var",c=>c.env.staging.vars.EXTRA="true"],
  ["unrelated production var",c=>c.env.production.vars.EXTRA="true"],
  ["changed keep_vars",c=>c.keep_vars=false],
  ["invalid mode",c=>c.env.staging.vars[modeKey]="unknown"],
  ["wrong worker name",c=>c.env.staging.name="pino-core"],
  ["unrelated config deletion",c=>delete c.env.staging.r2_buckets]
];
for(const [name,mutate] of badConfigs) test(`source config rejects ${name}`,()=>{const b=baseline(),candidate=setMode(b,"CHECKLIST_V1");mutate(candidate);assert.throws(()=>assertChecklistStagingModeConfigTransition(b,candidate,"BRIDGE","CHECKLIST_V1"));});
test("invalid prior mode or unsupported transition rejected",()=>{
 const b=setMode(baseline(),"HOLD");assert.throws(()=>assertChecklistStagingModeConfigTransition(b,setMode(b,"CHECKLIST_V1"),"HOLD","CHECKLIST_V1"));
 const c=setMode(baseline(),"invalid");assert.throws(()=>assertChecklistStagingModeConfigTransition(c,setMode(c,"CHECKLIST_V1"),"BRIDGE","CHECKLIST_V1"));
});
test("explicit HOLD to BRIDGE recovery remains nonauthorizing",()=>{const b=setMode(baseline(),"HOLD");const r=assertChecklistStagingModeConfigTransition(b,setMode(b,"BRIDGE"),"HOLD","BRIDGE");assert.equal(r.authorization,"NOT_EVALUATED");assert.equal(r.to,"BRIDGE")});
test("tracked valid source modes remain testable without changing real config",()=>{const original=tracked(),copy=structuredClone(original);for(const mode of ["BRIDGE","CHECKLIST_V1","HOLD"]){const source=setMode(original,mode);const before=dormantBaseline(source);assert.equal(readStagingMode(source),mode);assert.equal(readStagingMode(before),"BRIDGE");assert.equal(assertChecklistStagingModeConfigTransition(before,setMode(before,"CHECKLIST_V1"),"BRIDGE","CHECKLIST_V1").to,"CHECKLIST_V1");}assert.deepEqual(original,copy);const invalid=setMode(original,"invalid");assert.throws(()=>dormantBaseline(invalid))});

// PAP-2931: exact approved restricted sender may coexist with the original fences.
function recoveryMail(teamBindings) {
  teamBindings.push({name:"PINO_STAFF_PASSWORD_EMAIL",type:"send_email",allowed_sender_addresses:["no-reply@pinohouse.art"]},{name:"STAFF_PASSWORD_RESET_FROM_EMAIL",type:"plain_text",text:"no-reply@pinohouse.art"});
  if(!teamBindings.some(b=>b.name==="PINO_STAFF_PASSWORD_CORE")) teamBindings.push({name:"PINO_STAFF_PASSWORD_CORE",type:"service",service:"pino-core-staging",entrypoint:"StaffPasswordControlPlane"});
  return teamBindings;
}
const recoveryVariations = [
  ["missing restriction",b=>delete b.find(x=>x.type==="send_email").allowed_sender_addresses],
  ["foreign sender",b=>b.find(x=>x.type==="send_email").allowed_sender_addresses=["other@example.invalid"]],
  ["multiple senders",b=>b.find(x=>x.type==="send_email").allowed_sender_addresses.push("other@example.invalid")],
  ["extra mail binding",b=>b.push({name:"UNRELATED_EMAIL",type:"send_email",allowed_sender_addresses:["no-reply@pinohouse.art"]})],
  ["missing sender config",b=>b.splice(b.findIndex(x=>x.name==="STAFF_PASSWORD_RESET_FROM_EMAIL"),1)],
  ["missing mail binding",b=>b.splice(b.findIndex(x=>x.type==="send_email"),1)],
  ["wrong sender config",b=>b.find(x=>x.name==="STAFF_PASSWORD_RESET_FROM_EMAIL").text="other@example.invalid"],
  ["wrong mail binding type",b=>b.find(x=>x.type==="send_email").type="plain_text"],
  ["wrong recovery entrypoint",b=>b.find(x=>x.name==="PINO_STAFF_PASSWORD_CORE").entrypoint="FounderControlPlane"],
  ["unrelated bypass",b=>b.push({name:"AUTH_BYPASS",type:"plain_text",text:"true"})],
];

test("PAP-2931 exact recovery mail passes Checklist cutover",()=>{const f=fixture();recoveryMail(bindings(f.team));assert.equal(check(f).state,"BRIDGE_METADATA_VERIFIED");});
for(const [name,edit] of recoveryVariations)test("PAP-2931 cutover rejects "+name,()=>{const f=fixture();edit(recoveryMail(bindings(f.team)));assert.throws(()=>check(f));});
