import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {readGuestStagingMode as mode,assertGuestCdPre as pre,assertGuestCdPost as post,assertGuestQaReceipt as qa,guestQaSql} from "./pap1574-guest-cd-guard.mjs";
const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8")),M="GUEST_HOUSE_VISIT_MODE",T="TOS_GUEST_HOUSE_MODE",P="TOS_GUEST_HOUSE_CORE_VERSION_ID";
const C="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",N="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",S="cccccccc-cccc-4ccc-8ccc-cccccccccccc",H="a".repeat(40),R="42",DB="a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const c=m=>{const x=structuredClone(config);delete x.env.staging.vars[M];if(m!=="ABSENT")x.env.staging.vars[M]=m;return x;};
const t=(name,text)=>({name,type:"plain_text",text}),s=(name,entrypoint)=>({name,type:"service",service:"pino-core-staging",entrypoint});
const e=(id,bindings,prefix)=>({deployments:{success:true,result:{deployments:[{versions:[{version_id:id,percentage:100}],annotations:{"workers/message":prefix+" sha="+H+" run="+R}}]}},version:{success:true,result:{id,resources:{bindings}}}});
const core=(m="ABSENT",id=C)=>e(id,[t("APP_ENV","staging"),{name:"DB",type:"d1",id:DB},{name:"STAFF_PASSWORD_PEPPER",type:"secret_text"},...(m==="ABSENT"?[]:[t(M,m)])],"staging");
const team=(m="ABSENT")=>e(S,[t("APP_ENV","staging"),t("BO_UI_ONLY","enabled"),s("PINO_TOS_LEARNING_CORE","TosLearningControlPlane"),s("PINO_STAFF_PASSWORD_CORE","StaffPasswordControlPlane"),...(m==="ABSENT"?[]:[t(T,m),t(P,C)])],"team-cd-guarded staging");
const p=(from,to,tm="ABSENT")=>({config:c(to),previousVersionId:C,coreEvidence:core(from),teamEvidence:team(tm)});
test("guard-only default absent and explicit initial dormant consumer",()=>{assert.equal(mode(c("ABSENT")),"ABSENT");assert.equal(pre(p("ABSENT","ABSENT")).initial,false);const x=pre(p("ABSENT","GUEST_V1"));assert.equal(x.initial,true);assert.equal(x.teamVersionId,S);assert.throws(()=>pre(p("ABSENT","GUEST_V1","GUEST_V1")));});
test("steady active allows dormant or admitted Team and requires exact metadata",()=>{assert.equal(pre(p("GUEST_V1","GUEST_V1")).initial,false);assert.doesNotThrow(()=>pre(p("GUEST_V1","GUEST_V1","GUEST_V1")));assert.throws(()=>pre({...p("GUEST_V1","GUEST_V1"),expectedTeamVersionId:N}));});
test("explicit HOLD rollback and no automatic reactivation or omission",()=>{assert.doesNotThrow(()=>pre(p("GUEST_V1","HOLD")));assert.doesNotThrow(()=>pre(p("HOLD","HOLD")));for(const f of ["HOLD","GUEST_V1"])assert.throws(()=>pre(p(f,"ABSENT")));assert.throws(()=>pre(p("HOLD","GUEST_V1")));});
for(const [n,edit] of [["production flag",x=>x.env.production.vars[M]="GUEST_V1"],["dev flag",x=>x.vars[M]="GUEST_V1"],["wrong source DB",x=>x.env.staging.d1_databases[0].database_id=C],["prod DB alias",x=>x.env.production.d1_databases[0].database_id=DB],["keep vars false",x=>x.keep_vars=false],["invalid mode",x=>x.env.staging.vars[M]="enabled"]])test("reject config "+n,()=>{const x=c("GUEST_V1");edit(x);assert.throws(()=>mode(x));});
for(const [n,edit] of [["split",x=>x.deployments.result.deployments[0].versions.push({version_id:N,percentage:0})],["wrong id",x=>x.version.result.id=N],["wrong db",x=>x.version.result.resources.bindings.find(b=>b.name==="DB").id=N],["missing pepper",x=>x.version.result.resources.bindings.pop()],["unsafe flag",x=>x.version.result.resources.bindings.push(t("AUTH_TEST_MODE","true"))],["duplicate",x=>x.version.result.resources.bindings.push(t("APP_ENV","staging"))],["wrong provenance",x=>x.deployments.result.deployments[0].annotations["workers/message"]="other"],["mode typed secret",x=>x.version.result.resources.bindings.push({name:M,type:"secret_text",text:"GUEST_V1"})]])test("reject Core "+n,()=>{const x=p("ABSENT","GUEST_V1");edit(x.coreEvidence);assert.throws(()=>pre(x));});
for(const [n,edit] of [["foreign service",x=>x.version.result.resources.bindings.find(b=>b.type==="service").service="pino-core"],["wrong entrypoint",x=>x.version.result.resources.bindings.find(b=>b.type==="service").entrypoint="FounderControlPlane"],["stale pin",x=>x.version.result.resources.bindings.push(t(P,C))],["unsafe",x=>x.version.result.resources.bindings.push(t("AUTH_BYPASS","true"))],["wrong provenance",x=>x.deployments.result.deployments[0].annotations["workers/message"]="other"]])test("reject Team "+n,()=>{const x=p("ABSENT","GUEST_V1");edit(x.teamEvidence);assert.throws(()=>pre(x));});
test("exact post serving source, version, run, mode",()=>{const a={config:c("GUEST_V1"),coreEvidence:core("GUEST_V1",N),versionId:N,sourceSha:H,runId:R};assert.doesNotThrow(()=>post(a));for(const x of [{versionId:C},{sourceSha:"b".repeat(40)},{runId:"43"},{config:c("ABSENT")},{coreEvidence:core("HOLD",N)}])assert.throws(()=>post({...a,...x}));});
const row={centers:1,staff:1,roles:1,identities:2,exact_grants:2,role_grants:2,all_guest_grants:2,exact_assignment:1,role_assignments:1,fixtures:1,guest_receipts:1,guest_audits:1,assignment_audits:1,migration:1};
const receipt=r=>[{success:true,results:[r]}];
test("initial QA exact read-only counts, no partial or broadened grant",()=>{assert.equal(qa(receipt(row)).initialQa,"PASS");for(const k of Object.keys(row)){assert.throws(()=>qa(receipt({...row,[k]:0})));assert.throws(()=>qa(receipt({...row,[k]:row[k]+1})));}assert.throws(()=>qa([]));assert.throws(()=>qa([{success:false,results:[row]}]));assert.match(guestQaSql,/^WITH c AS /);assert.doesNotMatch(guestQaSql,/\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);});
test("protected CI/CD includes exact initial read-only QA and both mode fences",()=>{
 const cd=readFileSync(new URL("../.github/workflows/candidate-staging-deploy.yml",import.meta.url),"utf8"),ci=readFileSync(new URL("../.github/workflows/ci.yml",import.meta.url),"utf8");
 for(const w of [cd,ci])assert.ok(w.includes("scripts/pap1574-guest-cd-guard.node-test.mjs"));
 const before=cd.indexOf('guest_pre="$(node scripts/pap1574-guest-cd-guard.mjs pre'),qa=cd.indexOf('node scripts/pap1574-guest-cd-guard.mjs qa guest-initial-qa.json'),migration=cd.indexOf("npx wrangler d1 migrations apply"),recheck=cd.indexOf('guest_recheck="$(node scripts/pap1574-guest-cd-guard.mjs pre'),deploy=cd.indexOf("npx wrangler deploy --env staging"),after=cd.indexOf('if ! node scripts/pap1574-guest-cd-guard.mjs post'),rollback=cd.indexOf("npx wrangler rollback");
 assert.ok(before>=0&&before<qa&&qa<migration&&migration<recheck&&recheck<deploy&&deploy<after&&after<rollback);
 assert.ok(cd.includes('case "$GUEST_INITIAL_ACTIVATION" in')&&cd.includes('"$GUEST_TEAM_VERSION"'));
 assert.ok(cd.includes('node scripts/pap2484-checklist-cd-guard.mjs pre "$previous"')&&cd.includes('if ! node scripts/pap2484-checklist-cd-guard.mjs post "$deployed"'));
});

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

test("PAP-2931 exact recovery mail passes Guest metadata guard",()=>{const x=p("ABSENT","GUEST_V1");recoveryMail(x.teamEvidence.version.result.resources.bindings);assert.equal(pre(x).initial,true);});
for(const [name,edit] of recoveryVariations)test("PAP-2931 Guest rejects "+name,()=>{const x=p("ABSENT","GUEST_V1");edit(recoveryMail(x.teamEvidence.version.result.resources.bindings));assert.throws(()=>pre(x));});
