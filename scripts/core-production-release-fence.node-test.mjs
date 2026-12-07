import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decideProductionRollback } from './core-production-release-fence.mjs';
import verifierWorker from './pre-ga-production-verifier-worker.mjs';
const base={oldDeploymentId:'d-old',oldVersion:'v-old',candidateDeploymentId:'',candidateVersion:'v-new',candidateMarker:'run-marker',currentDeploymentId:'d-new',currentVersion:'v-new',currentMarker:'run-marker',previousDeploymentId:'d-old'};
test('mutation then CLI failure restores only the uniquely marked direct successor',()=>{assert.equal(decideProductionRollback(base),'RESTORE');assert.equal(decideProductionRollback({...base,currentMarker:'other'}),'REFUSE');assert.equal(decideProductionRollback({...base,previousDeploymentId:'d-other'}),'REFUSE');});
test('captured candidate deployment must match immutable active deployment',()=>{assert.equal(decideProductionRollback({...base,candidateDeploymentId:'d-new'}),'RESTORE');assert.equal(decideProductionRollback({...base,candidateDeploymentId:'d-candidate',currentDeploymentId:'d-external'}),'REFUSE');});
test('same-version external redeploy and different-version drift are refused',()=>{assert.equal(decideProductionRollback({...base,currentVersion:'v-old',currentDeploymentId:'d-old'}),'NOOP');assert.equal(decideProductionRollback({...base,currentVersion:'v-old',currentDeploymentId:'d-external'}),'REFUSE');assert.equal(decideProductionRollback({...base,currentVersion:'v-third'}),'REFUSE');});
test('canonical production workflow has late main and deployment fences and legacy writers deny stale candidates',()=>{const core=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');for(const token of ['main_predeploy','main_postdeploy','main_final','old_deployment_id','candidate_deployment_id','PINO_CORE_PRODUCTION_RELEASE:','core-production-release-fence.mjs','--release-fence','--classify-release-fence','Ward reconcile receipt state is partial or ambiguous']) assert.match(core,new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));for(const file of ['../.github/workflows/train2-wfm-onb-core-production-release.yml','../.github/workflows/wfm-onb-core-production-candidate-release.yml']) assert.match(readFileSync(new URL(file,import.meta.url),'utf8'),/LEGACY_OPERATOR_SUPERSEDED_BY_CANONICAL_CORE_RELEASE/);});

test('frozen ancestor compatibility authority is revalidated at every live-main release fence',()=>{
  const core=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  const authorityCalls=[...core.matchAll(/release-candidate-authority\.mjs verify/g)];
  assert.equal(authorityCalls.length,5,'request gate plus four downstream live-main fences must use one compatibility authority');
  for(const variable of ['main_now','main_predeploy','main_postdeploy','main_final']){
    assert.match(core,new RegExp('--current-main "\\\$'+variable+'"'),'each live-main fence must revalidate '+variable);
    assert.doesNotMatch(core,new RegExp('\\[ "\\\$'+variable+'" = "\\\$CORE_SHA" \\]'),'late release fences must not regress to exact-main equality');
  }
});

test('core hard-kill traffic recovery is durable and independently serialized',()=>{
  const release=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  const watchdog=readFileSync(new URL('../.github/workflows/production-release-recovery-watchdog.yml',import.meta.url),'utf8');
  const helper=readFileSync(new URL('./recover-worker-promotion.sh',import.meta.url),'utf8');
  const armedAt=release.indexOf('PINO_CORE_PRODUCTION_RELEASE: **RECOVERY_ARMED**');
  const deployAt=release.indexOf('versions deploy "${version_id}@100%"');
  assert.ok(armedAt>=0 && deployAt>armedAt,'durable marker must precede traffic mutation');
  assert.match(watchdog,/workflow_run:/);
  assert.match(watchdog,/workflows: \["Core Production Release"\]/);
  assert.match(watchdog,/group: pino-core-production/);
  assert.match(watchdog,/Workflow recency is not mutation ownership/);
  assert.match(watchdog,/newer same-SHA runs cannot suppress recovery/);
  assert.match(watchdog,/recover-worker-promotion\.sh 'pino-core'/);
  assert.match(helper,/REFUSE_OWNERSHIP/);
  assert.match(helper,/previous_deployment/);
});

test('bootstrap authority supersession ignores skipped and unsuccessful same-SHA workflow runs',()=> {
  const release=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  const selectors=[...release.matchAll(/latest_bootstrap(?:_run|_now)=.*?select\((.*?)\)\]\s*\|\s*sort_by/g)].map(m=>m[1]);
  assert.equal(selectors.length,2,'both predeploy and pre-promotion bootstrap selectors must be guarded');
  for (const selector of selectors) {
    assert.match(selector,/\.status=="completed"/);
    assert.match(selector,/\.conclusion=="success"/);
    assert.match(release,/status=success&head_sha=\$\{CORE_SHA\}/);
    assert.match(release,/sort_by\(\.id\)/);
    assert.match(selector,/starts with|starts_with|startswith|startsWith|starts_with|startswith/i);
  }
});


test('predecessor PASS receipt delegates immutable identity to versioned attestation',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  assert.ok(workflow.includes("sed -nE 's/^- Workflow run:[[:space:]]*([1-9][0-9]*)$/\\1/p'"));
  assert.match(workflow,/release-receipt-attestation\.mjs/);
  assert.match(workflow,/--cmd attest-predecessor/);
  assert.match(workflow,/PINO_CORE_RELEASE_PREDECESSOR_ATTESTATION/);
  assert.match(workflow,/schemaVersion/);
  assert.match(workflow,/deploymentId/);
  assert.match(workflow,/workerVersion/);
  assert.ok(!workflow.includes("sed -nE 's/^\\\\- Workflow run:"));
});

test('authenticated Founder smoke remains optional diagnostic; release does not block on E2E',()=> {
  const workflow=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  const smoke=readFileSync(new URL('./core-production-authenticated-bo-smoke.sh',import.meta.url),'utf8');
  const verifier=readFileSync(new URL('./pre-ga-production-verifier-worker.mjs',import.meta.url),'utf8');
  const config=readFileSync(new URL('./pre-ga-production-verification.wrangler.jsonc',import.meta.url),'utf8');
  const promotion=workflow.indexOf('versions deploy "${version_id}@100%"');
  const smokeCall=workflow.indexOf('core-production-authenticated-bo-smoke.sh',promotion);
  const terminalPass=workflow.lastIndexOf('CORE_PRODUCTION_RELEASE: **PASS**');
  assert.ok(promotion>=0 && terminalPass>promotion);assert.equal(smokeCall,-1,'production release must not invoke authenticated BO E2E after promotion');assert.doesNotMatch(workflow,/runAuthenticatedSmoke:true/);assert.match(workflow,/runAuthenticatedSmoke:false/);
  assert.match(workflow,/PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL/);
  assert.match(workflow,/PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_PASSWORD/);
  assert.match(config,/"binding": "TEAM"[\s\S]*"service": "pino-team-os"[\s\S]*"remote": true/);
  assert.match(smoke,/GITHUB_SHA/);
  assert.match(smoke,/core-production-bo-smoke-bundle/);
  assert.match(smoke,/npx --yes wrangler@4\.147\.0 dev --config/);
  assert.match(smoke,/\/prepare/);
  assert.doesNotMatch(verifier,/export\s*\{[^}]*\b(?:FIXTURE_LABEL|ROLE_KEY|ROLE_PERMISSIONS)\b[^}]*\}/, 'Worker entrypoint must not export non-handler fixture constants');
  assert.match(verifier,/login\(env, "bo\.pinohouse\.art", input\.founderEmail, input\.founderPassword\)/);
  assert.match(verifier,/requireExactData\(env, "bo\.pinohouse\.art", "\/api\/bo\/context"/);
  assert.match(verifier,/response\.status !== 200/);
  assert.match(verifier,/BO_CONTEXT_USER_MISMATCH/);
  assert.match(verifier,/BO_CONTEXT_EMAIL_MISMATCH/);
  assert.match(verifier,/BO_CONTEXT_STAFF_IDENTITY_MISMATCH/);
  assert.match(verifier,/context\.surface !== "BO" \|\| context\.entitled !== true/);
  assert.match(smoke,/smoke_deadline=\$\(\(SECONDS \+ 45\)\)/);
  assert.match(smoke,/net\.createServer\(\)/);
  assert.match(smoke,/--port "\$smoke_port"/);
  assert.match(smoke,/127\.0\.0\.1:\$\{smoke_port\}/);
  assert.doesNotMatch(smoke,/127\.0\.0\.1:8791/);
  assert.match(smoke,/--connect-timeout 2 --max-time "\$remaining"/);
  assert.match(smoke,/boContextVerified == true/);
});


const smokeInput={founderEmail:'founder@example.com',founderPassword:'founder-password',staffPassword:'unused-password',runId:'release-smoke-test',localDate:'2026-10-06'};
function smokeEnv(status,body){return{TEAM:{async fetch(request){const url=new URL(request.url);if(url.pathname==='/api/staff-auth/login')return Response.json({data:{userId:'founder-user',staffMemberId:null,email:smokeInput.founderEmail}},{status:200,headers:{'set-cookie':'pino_staff_password_session=test-session; Path=/; HttpOnly'}});if(url.pathname==='/api/bo/context'){if(status===204)return new Response(null,{status});return Response.json(body,{status});}if(url.pathname==='/api/bo/workforce/staff-registration-settings')return Response.json({data:{enabled:true}},{status:200});throw new Error('unexpected request: '+url.pathname);}}};}
async function runSmokePrepare(env){return verifierWorker.fetch(new Request('http://127.0.0.1/prepare',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(smokeInput)}),env);}
test('release smoke prepare accepts only exact verified Founder BO context',async()=>{const response=await runSmokePrepare(smokeEnv(200,{data:{userId:'founder-user',staffMemberId:null,email:smokeInput.founderEmail,surface:'BO',entitled:true}}));assert.equal(response.status,200);const body=await response.json();assert.equal(body.data.boContextVerified,true);assert.equal(body.data.founderUserId,'founder-user');});
for(const [name,status,body] of [['malformed HTTP 200',200,{data:{entitled:true}}],['HTTP 202',202,{data:{userId:'founder-user',email:smokeInput.founderEmail,surface:'BO',entitled:true}}],['HTTP 204',204,null]])test('release smoke prepare rejects '+name+' BO context',async()=>{const response=await runSmokePrepare(smokeEnv(status,body));assert.equal(response.status,500);});

import './production-authority/fresh-d1-preflight.node-test.mjs';
import './production-authority/fresh-d1-cutover-contract.node-test.mjs';
import './production-authority/fresh-d1-binding-plan.node-test.mjs';
import './production-authority/fresh-d1-recovery-contract.node-test.mjs';
import './production-authority/fresh-d1-q1-window.node-test.mjs';
import './production-authority/fresh-d1-operator-journal.node-test.mjs';
import './production-authority/full-greenfield-storage-review.node-test.mjs';
import './production-authority/full-greenfield-artifacts-review.node-test.mjs';
import './production-authority/greenfield-source-preflight.node-test.mjs';
import './production-authority/greenfield-provider-observer.node-test.mjs';
import './production-authority/greenfield-hosted-clean-target.node-test.mjs';
import './production-authority/greenfield-operator-preflight.node-test.mjs';
import './production-authority/greenfield-bundle-preflight.node-test.mjs';
import './production-authority/greenfield-release-request.node-test.mjs';
import './production-authority/greenfield-release-artifact-review.node-test.mjs';
import './production-authority/greenfield-protected-admission-review.node-test.mjs';

import './production-authority/greenfield-release-manifest-review.node-test.mjs';

import './production-authority/greenfield-final-release-manifest.node-test.mjs';

import './production-authority/greenfield-dependency-review.node-test.mjs';

import './production-authority/greenfield-protected-workflow.node-test.mjs';

import './production-authority/greenfield-account-token-inventory.node-test.mjs';

import './production-authority/greenfield-local-journal-store.node-test.mjs';
import './production-authority/greenfield-hosted-journal-store.node-test.mjs';
import './production-authority/greenfield-journal-bucket-observer.node-test.mjs';
import './production-authority/greenfield-hosted-journal-perimeter.node-test.mjs';
import './production-authority/greenfield-journal-perimeter-artifact-review.node-test.mjs';
import './production-authority/greenfield-hosted-journal-perimeter-review.node-test.mjs';
import './production-authority/greenfield-rest-journal-reader.node-test.mjs';

import './production-authority/legacy-core-recovery-binding-review.node-test.mjs';
import './production-authority/legacy-core-inline-recovery.node-test.mjs';

import './production-authority/greenfield-cutover-upload.node-test.mjs';
import './production-authority/greenfield-cutover-upload-execution.node-test.mjs';
import './production-authority/greenfield-cutover-version-readback.node-test.mjs';
import './production-authority/greenfield-candidate-release-evidence.node-test.mjs';
import './production-authority/greenfield-held-promotion.node-test.mjs';
import './production-authority/greenfield-cutover-live-proof.node-test.mjs';
import './production-authority/greenfield-protected-cutover-host.node-test.mjs';
import './production-authority/greenfield-ingress-service-binding.node-test.mjs';
import './production-authority/greenfield-held-cutover-recovery.node-test.mjs';
import './production-authority/greenfield-reopen-admission.node-test.mjs';
