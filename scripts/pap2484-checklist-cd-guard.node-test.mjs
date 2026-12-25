import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {assertChecklistCdPre,assertChecklistCdPost} from "./pap2484-checklist-cd-guard.mjs";
const source=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
const cv="00000000-0000-4000-8000-000000000001",tv="00000000-0000-4000-8000-000000000002",old="00000000-0000-4000-8000-000000000003",sourceSha="a".repeat(40),runId="42";
const k="CLASS_OPENING_CHECKLIST_MODE";
const txt=(name,text)=>({name,type:"plain_text",text});
const svc=(name,entrypoint)=>({name,type:"service",service:"pino-core-staging",entrypoint});
function cfg(mode){const c=structuredClone(source);delete c.env.staging.vars[k];if(mode!==undefined)c.env.staging.vars[k]=mode;return c}
function evidence(versionId,prefix,bindings){return {deployments:{success:true,result:{deployments:[{annotations:{"workers/message":prefix+" sha="+sourceSha+" run="+runId},versions:[{version_id:versionId,percentage:100}]}]}},version:{success:true,result:{id:versionId,resources:{bindings}}}}}
function core(mode){return evidence(cv,"staging",[txt("APP_ENV","staging"),{name:"DB",type:"d1",id:"a1eb92f1-66b8-4f03-a01b-73dfec1480f4"},{name:"STAFF_PASSWORD_PEPPER",type:"secret_text"},...(mode===undefined?[]:[txt(k,mode)])])}
function team(pin=cv){return evidence(tv,"team-cd-guarded staging",[txt("APP_ENV","staging"),txt("BO_UI_ONLY","enabled"),txt("CHECKLIST_M3_RUNTIME","enabled"),txt("CHECKLIST_M1_REVIEW","disabled"),txt("CHECKLIST_M3_CORE_VERSION_ID",pin),svc("PINO_HO_CHECKLIST_CORE","HoChecklistControlPlane"),svc("PINO_BO_CORE","BoAccessControlPlane"),svc("PINO_TOS_LEARNING_CORE","TosLearningControlPlane")])}
const pre=(config,coreEvidence,teamEvidence)=>assertChecklistCdPre({config,coreEvidence,teamEvidence,previousVersionId:cv});
const post=(config,coreEvidence,other={})=>assertChecklistCdPost({config,coreEvidence,versionId:cv,sourceSha,runId,...other});
test("default dormant existing delivery needs no Team access",()=>assert.equal(pre(cfg(),core()).to,"BRIDGE"));
test("explicit bridge may persist on dormant Core",()=>assert.equal(pre(cfg("BRIDGE"),core()).to,"BRIDGE"));
test("initial activation requires exact actual native Team pin",()=>assert.equal(pre(cfg("CHECKLIST_V1"),core(),team()).to,"CHECKLIST_V1"));
test("initial activation rejects missing Team",()=>assert.throws(()=>pre(cfg("CHECKLIST_V1"),core())));
test("initial activation rejects stale supplier pin",()=>assert.throws(()=>pre(cfg("CHECKLIST_V1"),core(),team(old))));
test("initial activation rejects M1 review still enabled",()=>{const t=team();t.version.result.resources.bindings.find(x=>x.name==="CHECKLIST_M1_REVIEW").text="enabled";assert.throws(()=>pre(cfg("CHECKLIST_V1"),core(),t))});
test("initial activation rejects missing dedicated HO service",()=>{const t=team();t.version.result.resources.bindings=t.version.result.resources.bindings.filter(x=>x.name!=="PINO_HO_CHECKLIST_CORE");assert.throws(()=>pre(cfg("CHECKLIST_V1"),core(),t))});
test("steady active Core release keeps native Team service despite historical pin",()=>assert.equal(pre(cfg("CHECKLIST_V1"),core("CHECKLIST_V1"),team(old)).to,"CHECKLIST_V1"));
test("steady active Core rejects dormant Team",()=>assert.throws(()=>pre(cfg("CHECKLIST_V1"),core("CHECKLIST_V1"))));
test("omitted config cannot silently rollback remote active mode",()=>assert.throws(()=>pre(cfg(),core("CHECKLIST_V1")),/Explicit tracked/));
test("explicit rollback bridge and hold need no active Team",()=>{for(const m of ["BRIDGE","HOLD"])assert.equal(pre(cfg(m),core("CHECKLIST_V1")).to,m)});
test("unsupported HOLD to active rejects",()=>assert.throws(()=>pre(cfg("CHECKLIST_V1"),core("HOLD"),team()),/Unsupported/));
test("split serving traffic rejects",()=>{const a=core();a.deployments.result.deployments[0].versions.push({version_id:old,percentage:0});assert.throws(()=>pre(cfg(),a))});
test("foreign D1 rejects",()=>{const a=core();a.version.result.resources.bindings.find(x=>x.name==="DB").id=old;assert.throws(()=>pre(cfg(),a))});
test("duplicate mode bindings reject",()=>{const a=core("BRIDGE");a.version.result.resources.bindings.push(txt(k,"BRIDGE"));assert.throws(()=>pre(cfg(),a))});
test("production or dev source mode rejected",()=>{const a=cfg();a.env.production.vars[k]="CHECKLIST_V1";assert.throws(()=>pre(a,core()))});
test("post exact default and active modes pass",()=>{assert.equal(post(cfg(),core()).mode,"BRIDGE");assert.equal(post(cfg("CHECKLIST_V1"),core("CHECKLIST_V1")).mode,"CHECKLIST_V1")});
test("post active omitted/incorrect binding rejects",()=>{assert.throws(()=>post(cfg("CHECKLIST_V1"),core()));assert.throws(()=>post(cfg("BRIDGE"),core()))});
test("post provenance/version rejects",()=>{assert.throws(()=>post(cfg(),core(),{sourceSha:"b".repeat(40)}));assert.throws(()=>post(cfg(),core(),{versionId:old}))});
test("workflow pre before D1 writes, post within existing rollback smoke fence",()=>{
 const w=readFileSync(new URL("../.github/workflows/candidate-staging-deploy.yml",import.meta.url),"utf8");
 const pre=w.indexOf('node scripts/pap2484-checklist-cd-guard.mjs pre "$previous"'),apply=w.indexOf("wrangler d1 migrations apply"),post=w.indexOf('node scripts/pap2484-checklist-cd-guard.mjs post "$deployed"'),rollback=w.indexOf('npx wrangler rollback');
 assert.ok(pre>=0&&pre<apply&&apply<post&&post<rollback);
 assert.ok(w.includes('if ! node scripts/pap2484-checklist-cd-guard.mjs post "$deployed"; then')&&w.includes("smoke_ok=false"));
 assert.ok(w.includes("group: pino-core-staging-d1-mutation")&&w.includes("group: pino-core-staging-worker-mutation"));
});
test("HOLD recovery requires explicit BRIDGE, not omission or direct active",()=>{assert.equal(pre(cfg("BRIDGE"),core("HOLD")).to,"BRIDGE");assert.throws(()=>pre(cfg(),core("HOLD")),/Explicit tracked/);assert.throws(()=>pre(cfg("CHECKLIST_V1"),core("HOLD"),team()),/Unsupported/)});
test("mandatory existing CI and CD run both Checklist guard suites",()=>{for(const path of ["ci.yml","candidate-staging-deploy.yml"]){const w=readFileSync(new URL("../.github/workflows/"+path,import.meta.url),"utf8");assert.ok(w.split("\n").some(line=>line.includes("node --test scripts/staging-cd-guard.node-test.mjs")&&line.includes("scripts/pap2484-checklist-cd-guard.node-test.mjs")&&line.includes("scripts/pap2484-checklist-cutover-preflight.node-test.mjs")))}});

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

test("PAP-2931 exact recovery mail passes steady Checklist and initial cutover",()=>{for(const prior of [undefined,"CHECKLIST_V1"]){const t=team();recoveryMail(t.version.result.resources.bindings);assert.equal(pre(cfg("CHECKLIST_V1"),core(prior),t).to,"CHECKLIST_V1")}});
for(const [name,edit] of recoveryVariations)test("PAP-2931 Checklist rejects "+name,()=>{const t=team(), b=recoveryMail(t.version.result.resources.bindings);edit(b);assert.throws(()=>pre(cfg("CHECKLIST_V1"),core("CHECKLIST_V1"),t));});

test("steady split requires the live Staging Founder checklist binding",()=>{
  const t=team(old);
  t.version.result.resources.bindings=t.version.result.resources.bindings.filter(x=>x.name!=="PINO_HO_CHECKLIST_CORE");
  const ho=svc("PINO_HO_CHECKLIST_CORE","HoChecklistControlPlane");
  const env=txt("APP_ENV","staging");
  const check=founderEvidence=>assertChecklistCdPre({config:cfg("CHECKLIST_V1"),previousVersionId:cv,
    coreEvidence:core("CHECKLIST_V1"),teamEvidence:t,founderEvidence});
  const founder=evidence(old,"founder",[env,ho]);
  assert.equal(check(founder).to,"CHECKLIST_V1");
  assert.throws(()=>check());
  for(const patch of [{service:"wrong"},{entrypoint:"wrong"},{type:"plain_text"}]){
    assert.throws(()=>check(evidence(old,"founder",[env,{...ho,...patch}])));
  }
  assert.throws(()=>check(evidence(old,"founder",[txt("APP_ENV","wrong"),ho])));
  founder.deployments.result.deployments[0].versions[0].percentage=50;
  assert.throws(()=>check(founder));
});
