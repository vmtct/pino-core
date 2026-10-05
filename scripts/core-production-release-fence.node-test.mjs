import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decideProductionRollback } from './core-production-release-fence.mjs';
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


test('post-promotion BO smoke is Founder-authenticated, remote-Team-bound, and rollback-coupled',()=>{
  const release=readFileSync(new URL('../.github/workflows/core-production-release.yml',import.meta.url),'utf8');
  const config=readFileSync(new URL('./core-production-release-smoke.wrangler.jsonc',import.meta.url),'utf8');
  const worker=readFileSync(new URL('./core-production-release-smoke-worker.mjs',import.meta.url),'utf8');
  const promotionAt=release.indexOf('promotion_attempted=1');
  const deployAt=release.indexOf('versions deploy "${version_id}@100%"');
  const smokeAt=release.indexOf('Registry Control Plane v2 release gate: prove Founder BO access through the real remote Team service binding after promotion.');
  const disarmAt=release.indexOf('promotion_attempted=0',smokeAt);
  assert.ok(promotionAt>=0 && deployAt>promotionAt && smokeAt>deployAt && disarmAt>smokeAt,'authenticated BO smoke must execute after 100% promotion while rollback ownership remains armed');
  const smokeBlock=release.slice(smokeAt,disarmAt);
  assert.match(smokeBlock,/PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL/);
  assert.match(smokeBlock,/PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_PASSWORD/);
  assert.match(smokeBlock,/core-production-release-smoke\.wrangler\.jsonc/);
  assert.match(smokeBlock,/Authenticated post-promotion BO smoke returned HTTP/);
  assert.match(smokeBlock,/fail "Authenticated post-promotion BO smoke/);
  assert.match(config,/"binding": "TEAM"/);
  assert.match(config,/"service": "pino-team-os"/);
  assert.match(config,/"remote": true/);
  assert.match(worker,/env\.TEAM\.fetch/);
  assert.match(worker,/\/api\/staff-auth\/login/);
  assert.match(worker,/\/api\/bo\/context/);
});
