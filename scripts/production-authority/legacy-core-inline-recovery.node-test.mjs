import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decideLegacyCoreRollback as decide} from '../core-production-release-fence.mjs';

const oldVersion = '11111111-1111-4111-8111-111111111111';
const candidateVersion = '22222222-2222-4222-8222-222222222222';
const oldDeployment = '33333333-3333-4333-8333-333333333333';
const candidateDeployment = '44444444-4444-4444-8444-444444444444';
const otherDeployment = '55555555-5555-4555-8555-555555555555';
const oldDb = '2f26900d-ffa0-40aa-9d4e-01b72eb4bd71';
const freshDb = 'b7c0f18c-afc2-4f2c-beed-949838d9bbfd';
const marker = 'PINO_CORE_PRODUCTION_RELEASE:' + 'a'.repeat(40) + ':123:1:66666666-6666-4666-8666-666666666666';
const version = id => ({success:true, errors:[], result:{id, resources:{bindings:[{type:'d1', name:'DB', id:oldDb}]}}});

function fixture(baseline = false) {
  const current = baseline
    ? {id:oldDeployment, versions:[{version_id:oldVersion, percentage:100}]}
    : {id:candidateDeployment, versions:[{version_id:candidateVersion, percentage:100}], annotations:{'workers/message':marker}};
  const observation = {success:true, errors:[], result:{deployments:baseline ? [current] : [current, {id:oldDeployment}]}};
  return {
    worker:'pino-core', oldDeploymentId:oldDeployment, oldVersion,
    candidateDeploymentId:'', candidateVersion, candidateMarker:marker,
    oldVersionDetail:version(oldVersion), candidateVersionDetail:version(candidateVersion),
    initialDeploymentReadback:observation, latestDeploymentReadback:structuredClone(observation)
  };
}
function stable(f) {
  f.latestDeploymentReadback = structuredClone(f.initialDeploymentReadback);
  return f;
}

test('legacy inline recovery admits exact same-D1 direct successor with or without captured deployment ID', () => {
  const f = fixture();
  assert.equal(decide(f), 'RESTORE');
  f.candidateDeploymentId = candidateDeployment;
  assert.equal(decide(f), 'RESTORE');
});
test('legacy inline recovery baseline NOOP needs no attempted-run marker or previous deployment', () => {
  const f = fixture(true);
  assert.equal(decide(f), 'NOOP');
  f.initialDeploymentReadback.result.deployments[0].annotations = {'workers/message':'prior legitimate release'};
  assert.equal(decide(stable(f)), 'NOOP');
});
test('legacy inline recovery accepts the provider database_id alias only when unambiguous', () => {
  const f = fixture();
  for (const detail of [f.oldVersionDetail, f.candidateVersionDetail]) {
    const db = detail.result.resources.bindings[0];
    delete db.id;
    db.database_id = oldDb;
  }
  assert.equal(decide(f), 'RESTORE');
});

for (const baseline of [false, true]) {
  for (const target of ['oldVersionDetail', 'candidateVersionDetail']) {
    for (const [label, mutate] of [
      ['fresh D1', d => {d.result.resources.bindings[0].id = freshDb;}],
      ['missing immutable version proof', d => {delete d.result.resources;}],
      ['wrong immutable version identity', d => {d.result.id = otherDeployment;}],
      ['provider error', d => {d.errors = [{code:9109}];}],
      ['duplicate binding', d => {d.result.resources.bindings.push({type:'d1',name:'DB',id:oldDb});}],
      ['conflicting DB alias', d => {d.result.resources.bindings[0].database_id = freshDb;}]
    ]) test('legacy inline ' + (baseline ? 'NOOP' : 'RESTORE') + ' refuses ' + target + ': ' + label, () => {
      const f = fixture(baseline);
      mutate(f[target]);
      assert.equal(decide(f), 'REFUSE');
    });
  }
}

for (const [label, mutate] of [
  ['different worker', f => {f.worker = 'pino-core-staging';}],
  ['fresh mode marker', f => {f.candidateMarker = marker.replace('PINO_CORE_PRODUCTION_RELEASE', 'PINO_CORE_FULL_GREENFIELD_RELEASE');}],
  ['unknown marker', f => {f.candidateMarker = 'caller-verified';}],
  ['malformed old deployment', f => {f.oldDeploymentId = 'latest';}],
  ['malformed captured deployment', f => {f.candidateDeploymentId = [candidateDeployment];}],
  ['captured external deployment', f => {f.candidateDeploymentId = otherDeployment;}],
  ['captured baseline alias', f => {f.candidateDeploymentId = oldDeployment;}],
  ['old/candidate version alias', f => {f.candidateVersion = oldVersion; f.candidateVersionDetail = version(oldVersion);}]
]) test('legacy inline recovery refuses ' + label, () => {
  const f = fixture();
  mutate(f);
  assert.equal(decide(f), 'REFUSE');
});

for (const target of ['initialDeploymentReadback', 'latestDeploymentReadback']) {
  for (const [label, mutate] of [
    ['unsuccessful envelope', r => {r.success = false;}],
    ['errors envelope', r => {r.errors = [{code:9109}];}],
    ['missing errors', r => {delete r.errors;}],
    ['empty deployments', r => {r.result.deployments = [];}],
    ['two active versions', r => {r.result.deployments[0].versions.push({version_id:oldVersion, percentage:100});}],
    ['split traffic', r => {r.result.deployments[0].versions[0].percentage = 50;}],
    ['string percentage', r => {r.result.deployments[0].versions[0].percentage = '100';}],
    ['malformed version', r => {r.result.deployments[0].versions[0].version_id = [candidateVersion];}],
    ['malformed annotations', r => {r.result.deployments[0].annotations = []; }]
  ]) test('legacy inline recovery refuses ' + target + ': ' + label, () => {
    const f = fixture();
    mutate(f[target]);
    assert.equal(decide(f), 'REFUSE');
  });
}

for (const [label, mutate] of [
  ['same-version external redeploy', r => {r.result.deployments[0].id = otherDeployment;}],
  ['marker drift', r => {r.result.deployments[0].annotations['workers/message'] = marker + '-other';}],
  ['predecessor drift', r => {r.result.deployments[1].id = otherDeployment;}],
  ['active version drift', r => {r.result.deployments[0].versions[0].version_id = oldVersion;}]
]) test('legacy inline recovery refuses intervening ' + label, () => {
  const f = fixture();
  mutate(f.latestDeploymentReadback);
  assert.equal(decide(f), 'REFUSE');
});

for (const [label, mutate] of [
  ['wrong marker despite captured candidate ID', r => {r.result.deployments[0].annotations['workers/message'] = marker + '-other';}],
  ['wrong predecessor despite captured candidate ID', r => {r.result.deployments[1].id = otherDeployment;}],
  ['missing predecessor despite captured candidate ID', r => {r.result.deployments.pop();}]
]) test('legacy inline recovery refuses stable ' + label, () => {
  const f = fixture();
  f.candidateDeploymentId = candidateDeployment;
  mutate(f.initialDeploymentReadback);
  assert.equal(decide(stable(f)), 'REFUSE');
});

test('legacy inline baseline NOOP refuses ambiguous traffic or changed deployment identity', () => {
  const f = fixture(true);
  f.initialDeploymentReadback.result.deployments[0].versions.push({version_id:candidateVersion, percentage:100});
  assert.equal(decide(stable(f)), 'REFUSE');
  const changed = fixture(true);
  changed.latestDeploymentReadback.result.deployments[0].id = otherDeployment;
  assert.equal(decide(changed), 'REFUSE');
});
test('legacy inline recovery ignores caller scalar observations and PASS flags', () => {
  const f = fixture();
  f.currentVersion = oldVersion;
  f.currentDeploymentId = oldDeployment;
  f.bindingVerified = true;
  assert.equal(decide(f), 'RESTORE');
  delete f.oldVersionDetail;
  assert.equal(decide(f), 'REFUSE');
});
test('legacy inline recovery refuses missing or malformed envelopes without throwing', () => {
  for (const bad of [undefined, null, false, [], {}, {worker:'pino-core'}]) assert.equal(decide(bad), 'REFUSE');
  for (const field of ['oldVersionDetail', 'candidateVersionDetail', 'initialDeploymentReadback', 'latestDeploymentReadback']) {
    const f = fixture();
    f[field] = null;
    assert.equal(decide(f), 'REFUSE');
  }
});

test('canonical inline recovery brackets raw binding reads before the guarded CLI and any decision', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/core-production-release.yml', import.meta.url), 'utf8');
  const body = workflow.slice(workflow.indexOf('          rollback() {'), workflow.indexOf('          fail() {'));
  const ordered = ['rollback_state=', 'rollback_old_detail=', 'rollback_candidate_detail=', 'rollback_latest=', 'node scripts/core-production-release-fence.mjs', 'case "$rollback_decision"', 'versions deploy'];
  let prior = -1;
  for (const token of ordered) {
    const at = body.indexOf(token);
    assert.ok(at > prior, token + ' must follow the previous guard');
    prior = at;
  }
  for (const field of ['oldVersionDetail', 'candidateVersionDetail', 'initialDeploymentReadback', 'latestDeploymentReadback']) {
    assert.ok(body.includes('--argjson ' + field), 'actual API envelope must be passed: ' + field);
  }
  assert.ok(body.includes('[ "$CORE_WORKER" = pino-core ]'));
  assert.doesNotMatch(body, /head -1/);
  assert.ok(body.includes('.errors|type=="array" and length==0'));
  assert.ok(body.includes('test("^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$")'));
  assert.ok(workflow.includes('Recovery was refused or could not be verified; the final deployment requires readback.'));
  assert.doesNotMatch(workflow, /no external deployment was overwritten/);
  assert.ok(body.includes('length==1 and .[0].version_id==$old and .[0].percentage==100'));
  assert.ok(body.includes('$decision=="NOOP" and .result.deployments[0].id==$baseline'));
  assert.ok(body.includes('.result.deployments[1].id==$observed'));
  const cli = readFileSync(new URL('../core-production-release-fence.mjs', import.meta.url), 'utf8');
  assert.ok(cli.includes('process.stdout.write(decideLegacyCoreRollback(JSON.parse(process.argv[2]))'));
});
