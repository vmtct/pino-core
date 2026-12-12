import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { canonicalJson, hashBytes, hashCanonical } from './core-cd-v2-canonical.mjs';
import { m4BootstrapScope } from './core-cd-v2-m4-bootstrap.mjs';
import { initializeM4cSubmissionClaims, openM4cSubmissionClaims } from './core-cd-v2-m4c-submission-claim.mjs';
import { createM4cClaimedOperator } from './core-cd-v2-m4c-claimed-operator.mjs';
import { createM4cNativeInventoryReader } from './core-cd-v2-m4c-native-inventory.mjs';
import { createM4cProtectedCloudflareOperator } from './core-cd-v2-m4c-protected-cloudflare.mjs';
import { createM4cNativeAdmissionVerifier } from './core-cd-v2-m4c-native-admission.mjs';
import { createM4cProtectedRunner, identifyM4cClaimStore, runM4cProtectedHost } from './core-cd-v2-m4c-protected-runner.mjs';
import { prepareOperatorAbiStep } from './core-cd-v2-m4b-operator-abi.mjs';
import { CONTROL } from './core-cd-v2-m4a-native-preflight.mjs';

const now = '2026-12-12T09:01:00.000Z';
const phases = ['predecessor', 'distractor', 'candidate'];
const id = n => '11111111-2222-4333-8444-' + String(n).padStart(12, '0');

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pino-m4c-claim-test-'));
  const database = join(dir, 'claims.sqlite');
  assert.throws(() => openM4cSubmissionClaims(database), { code: 'ENOENT' });
  initializeM4cSubmissionClaims(database);
  assert.throws(() => initializeM4cSubmissionClaims(database), { code: 'EEXIST' });
  const connections = [];
  t.after(() => {
    for (const conn of connections) conn.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const open = () => {
    const conn = openM4cSubmissionClaims(database);
    connections.push(conn);
    return conn;
  };
  const close = conn => {
    connections.splice(connections.indexOf(conn), 1);
    conn.close();
  };
  const scope = m4BootstrapScope();
  const target = {
    accountId: scope.accountId, workerId: 'b'.repeat(32), workerName: scope.name,
    d1Id: id(2), d1Name: scope.name, r2Name: scope.name, r2Jurisdiction: 'default',
  };
  const manifest = {
    kind: 'PINO_CDV2_OPERATOR_ABI_V1', operationId: id(1), sourceSha: 'a'.repeat(40),
    scopeSha256: hashCanonical(scope), target, bootstrapReceiptSha256: 'c'.repeat(64),
    decisionSha256: 'd'.repeat(64), issuedAt: '2026-12-12T09:00:00.000Z',
    expiresAt: '2026-12-12T09:59:00.000Z',
  };
  const initial = {
    target, observedAt: now, complete: true,
    perimeter: { workersDev: false, previews: false, routeCount: 0, domainCount: 0, scheduleCount: 0 },
    versions: [], serving: null, readbackSha256: 'e'.repeat(64),
  };
  return { database, open, close, manifest, initial };
}

function observeVersion(claim, before, versionId) {
  const { body, intent } = claim;
  const version = {
    id: versionId, tag: body.annotations['workers/tag'],
    moduleSha256: hashBytes(Buffer.from(body.modules[0].content_base64, 'base64')),
    bindings: body.bindings.map(binding => {
      if (binding.type !== 'inherit') return binding;
      const predecessor = before.versions.find(v => v.id === binding.version_id);
      return predecessor.bindings.find(b => b.name === binding.name);
    }),
  };
  return {
    ...before, versions: [...before.versions, version],
    serving: intent.request.query.deploy ? { versionId, percentage: 100 } : before.serving,
  };
}

test('a committed claim survives re-opening and cannot be reissued under a new operation ID', t => {
  const { open, close, manifest, initial } = fixture(t);
  const input = { manifest, phase: 'predecessor', observation: initial, now };
  const first = open();
  assert.equal(first.claim(input).sendable, false);
  close(first);
  const second = open();
  assert.throws(() => second.claim(input), /M4C_CLAIM_EXISTS/);
  assert.throws(() => second.claim({ ...input, manifest: { ...manifest, operationId: id(9) } }), /M4C_CLAIM_EXISTS/);
});

test('the next phase requires the committed prior readback and matches its inventory', t => {
  const { open, close, manifest, initial } = fixture(t);
  const a = open();
  const b = open();
  let observation = initial;
  for (const [index, phase] of phases.entries()) {
    const claim = a.claim({ manifest, phase, observation, now });
    assert.equal(claim.sendable, false);
    assert.equal(claim.effectAuthorized, false);
    const after = observeVersion(claim, observation, id(index + 3));
    const next = phases[index + 1];
    if (next) assert.throws(() => b.claim({ manifest, phase: next, observation: after, now }), /PRIOR_READBACK_MISSING/);
    assert.equal(b.reconcile({ manifest, phase, after, now }).status, 'M4C_READBACK_RECORDED_REVIEW_ONLY');
    assert.equal(a.reconcile({ manifest, phase, after, now }).releaseAuthorized, false);
    if (next) {
      const unrelated = {
        ...after,
        versions: after.versions.map((v, i) => i === 0 ? { ...v, id: id(19) } : v),
        serving: { versionId: id(19), percentage: 100 },
      };
      assert.throws(() => a.claim({ manifest, phase: next, observation: unrelated, now }), /PRIOR_READBACK_MISSING/);
    }
    observation = after;
  }
  close(b);
  assert.equal(observation.serving.versionId, id(3));
  assert.equal(observation.versions[2].bindings[2].text, observation.versions[0].bindings[2].text);
});

test('ambiguous submission outcomes do not permit replay or later effects', t => {
  const { open, manifest, initial } = fixture(t);
  const store = open();
  const input = { manifest, phase: 'predecessor', observation: initial, now };
  const claim = store.claim(input);
  assert.throws(() => store.reconcile({ manifest, phase: 'predecessor', after: initial, now }), /VERSION_COUNT/);
  assert.throws(() => store.claim(input), /M4C_CLAIM_EXISTS/);
  const after = observeVersion(claim, initial, id(3));
  assert.throws(() => store.claim({ manifest, phase: 'distractor', observation: after, now }), /PRIOR_READBACK_MISSING/);
  const first = store.reconcile({ manifest, phase: 'predecessor', after, now });
  const later = { ...after, readbackSha256: 'f'.repeat(64) };
  assert.equal(store.reconcile({ manifest, phase: 'predecessor', after: later, now }).readbackSha256, first.readbackSha256);
  const conflicting = observeVersion(claim, initial, id(4));
  assert.throws(() => store.reconcile({ manifest, phase: 'predecessor', after: conflicting, now }), /READBACK_CONFLICT/);
});

test('the operator binds admission to the exact durable intent before calling the sender', async t => {
  const { open, manifest, initial } = fixture(t);
  const claims = open();
  const independent = open();
  const phase = 'predecessor';
  const authority = 'f'.repeat(64);
  let inventory = initial;
  let failAdmission = true;
  let calls = 0;
  const operator = createM4cClaimedOperator({
    claims, clock: () => now, readInventory: () => inventory,
    verifyNativeAdmission: ({ intentSha256 }) => ({
      intentSha256: failAdmission ? '0'.repeat(64) : intentSha256, evidenceSha256: authority,
    }),
    sendOnce: request => {
      calls++;
      assert.equal(request.admissionSha256, authority);
      assert.equal(hashBytes(Buffer.from(request.body)), request.request.bodySha256);
      assert.throws(() => independent.claim({ manifest, phase, observation: initial, now }), /M4C_CLAIM_EXISTS/);
      inventory = observeVersion({ body: JSON.parse(request.body), intent: { request: request.request } }, initial, id(3));
      return { versionId: id(3) };
    },
  });
  await assert.rejects(operator.submit({ manifest, phase }), /NATIVE_ADMISSION_REQUIRED/);
  assert.equal(calls, 0);
  failAdmission = false;
  const result = await operator.submit({ manifest, phase });
  assert.equal(calls, 1);
  assert.equal(result.admissionSha256, authority);
  assert.equal(result.status, 'M4C_READBACK_RECORDED_REVIEW_ONLY');
  assert.equal(result.releaseAuthorized, false);
});

test('an uncertain submission can be reconciled after expiry and never retransmitted', async t => {
  const { open, close, manifest, initial } = fixture(t);
  const claims = open();
  let inventory = initial;
  let time = now;
  let sends = 0;
  const phase = 'predecessor';
  const io = {
    clock: () => time, readInventory: () => inventory,
    verifyNativeAdmission: ({ intentSha256 }) => ({ intentSha256, evidenceSha256: 'f'.repeat(64) }),
    sendOnce: request => {
      sends++;
      inventory = observeVersion({ body: JSON.parse(request.body), intent: { request: request.request } }, initial, id(3));
      throw Error('lost response');
    },
  };
  await assert.rejects(createM4cClaimedOperator({ claims, ...io }).submit({ manifest, phase }), /RECONCILE_ONLY/);
  close(claims);
  const restarted = createM4cClaimedOperator({ claims: open(), ...io });
  time = '2026-12-12T10:00:00.000Z';
  inventory = { ...inventory, observedAt: time };
  assert.equal((await restarted.reconcile({ manifest, phase })).versionId, id(3));
  await assert.rejects(restarted.submit({ manifest, phase: 'distractor' }), /OP_ABI_WINDOW/);
  assert.equal(sends, 1);
});

test('a response UUID mismatch leaves the phase blocked until independent reconciliation', async t => {
  const { open, manifest, initial } = fixture(t);
  let inventory = initial;
  const operator = createM4cClaimedOperator({
    claims: open(), clock: () => now, readInventory: () => inventory,
    verifyNativeAdmission: ({ intentSha256 }) => ({ intentSha256, evidenceSha256: 'f'.repeat(64) }),
    sendOnce: request => {
      inventory = observeVersion({ body: JSON.parse(request.body), intent: { request: request.request } }, initial, id(3));
      return { versionId: id(4) };
    },
  });
  await assert.rejects(operator.submit({ manifest, phase: 'predecessor' }), /RESPONSE_READBACK_MISMATCH/);
  await assert.rejects(operator.submit({ manifest, phase: 'distractor' }), /PRIOR_READBACK_MISSING/);
  assert.equal((await operator.reconcile({ manifest, phase: 'predecessor' })).versionId, id(3));
});

function nativeReader(manifest, overrides = {}) {
  const { target } = manifest;
  const account = '/accounts/' + target.accountId;
  const worker = account + '/workers/workers/' + target.workerId;
  const script = account + '/workers/scripts/' + target.workerName;
  const bucket = account + '/r2/buckets/' + target.r2Name;
  const zone = 'a'.repeat(32);
  const routes = '/zones/' + zone + '/workers/routes';
  const create = '2026-12-12T08:50:00.000Z';
  const calls = [];
  const envelope = (result, result_info) => ({ success: true, errors: [], result, ...(result_info && { result_info }) });
  const page = (rows, per_page) => ({ page: 1, per_page, count: rows.length, total_count: rows.length });
  const responses = new Map([
    [worker, envelope({ id: target.workerId, name: target.workerName, deployed_on: null, subdomain: { enabled: false, previews_enabled: false } })],
    [account + '/d1/database/' + target.d1Id, envelope({ uuid: target.d1Id, name: target.d1Name })],
    [bucket, envelope({ name: target.r2Name, jurisdiction: 'default', creation_date: create })],
    [bucket + '/domains/managed', envelope({ enabled: false })],
    [bucket + '/domains/custom', envelope({ domains: [] })],
    [worker + '/versions', envelope([], page([], 10))],
    [script + '/deployments', envelope({ deployments: [] }, page([], 10))],
    [script + '/schedules', envelope({ schedules: [] })],
    [account + '/workers/domains', envelope([], page([], 0))],
    ['/zones', envelope([{ id: zone, account: { id: target.accountId } }], page([zone], 50))],
    [routes, envelope([{ script: 'other-worker' }])],
  ]);
  const readInventory = createM4cNativeInventoryReader({
    target, r2CreatedAt: create, clock: () => now,
    read: request => {
      assert.equal(request.method, 'GET');
      calls.push(request);
      const value = responses.get(request.path);
      assert.ok(value, request.path);
      return Buffer.from(JSON.stringify(typeof value === 'function' ? value() : value));
    },
    ...overrides,
  });
  return { readInventory, calls, responses, worker, script, routes, bucket, envelope, page, create };
}

test('native inventory brackets the exact disposable perimeter using GET only', async t => {
  const { manifest, open } = fixture(t);
  const { readInventory, calls } = nativeReader(manifest);
  const before = await readInventory(manifest.target);
  assert.equal(before.complete, true);
  assert.equal(before.serving, null);
  assert.equal(calls.length, 22);
  assert.equal(open().claim({ manifest, phase: 'predecessor', observation: before, now }).intent.attemptBudget, 1);
  const previous = calls.length;
  await assert.rejects(readInventory({ ...manifest.target, workerName: 'pino-core' }), /TARGET_DRIFT/);
  assert.equal(calls.length, previous);
});

function exposeNativeVersion({ responses, worker, script, envelope, page }, body, model, versionId) {
  const row = model.versions.at(-1);
  const listed = model.versions.map(({ id }) => ({ id }));
  responses.set(worker + '/versions', envelope(listed, page(listed, 10)));
  responses.set(worker + '/versions/' + versionId, envelope({
    id: versionId, main_module: 'index.js', created_on: now, number: listed.length, source: 'api', author_id: 'fixture',
    startup_time_ms: 0, urls: [], usage_model: 'standard', compatibility_date: '2026-12-12', compatibility_flags: [],
    annotations: { 'workers/tag': row.tag }, bindings: row.bindings, modules: body.modules,
    env: Object.fromEntries(row.bindings.map(({ name, ...binding }) => [name, binding])),
  }));
  if (model.serving?.versionId === versionId) {
    const previous = responses.get(worker);
    responses.set(worker, envelope({ ...previous.result, deployed_on: now }));
    responses.set(script + '/deployments', envelope({ deployments: [{
      id: id(8), created_on: now, source: 'api', strategy: 'percentage', annotations: {},
      versions: [{ version_id: versionId, percentage: 100 }],
    }] }, page([versionId], 10)));
  }
}

test('native inventory hashes exact module bytes and reads the serving predecessor', async t => {
  const { manifest, open, initial } = fixture(t);
  const claims = open();
  const native = nativeReader(manifest);
  const claim = claims.claim({ manifest, phase: 'predecessor', observation: initial, now });
  const deployedId = id(3);
  const model = observeVersion(claim, initial, deployedId);
  exposeNativeVersion(native, claim.body, model, deployedId);
  const after = await native.readInventory(manifest.target);
  assert.deepEqual(after.versions, model.versions);
  assert.deepEqual(after.serving, model.serving);
  assert.equal(claims.reconcile({ manifest, phase: 'predecessor', after, now }).versionId, deployedId);
});

const readerToken = 'fixture-reader-role';
const writerToken = 'fixture-writer-role';
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

function protectedTransport(native, onPost, allowNonServing = false) {
  return (rawUrl, request) => {
    const url = new URL(rawUrl);
    assert.equal(url.origin, 'https://api.cloudflare.com');
    assert.ok(url.pathname.startsWith('/client/v4/'));
    assert.equal(request.redirect, 'error');
    const path = url.pathname.slice('/client/v4'.length);
    if (request.method === 'POST') {
      assert.equal(path, native.worker + '/versions');
      assert.ok(url.search === '?deploy=true' || (allowNonServing && url.search === '?deploy=false'));
      assert.equal(request.headers.Authorization, 'Bearer ' + writerToken);
      return onPost(JSON.parse(request.body), url.searchParams.get('deploy') === 'true');
    }
    assert.equal(request.method, 'GET');
    assert.equal(request.headers.Authorization, 'Bearer ' + readerToken);
    assert.equal(request.body, undefined);
    const response = native.responses.get(path);
    assert.ok(response, path);
    return jsonResponse(typeof response === 'function' ? response() : response);
  };
}

test('protected transport uses the reader for inventory and loads the writer only after the durable claim', async t => {
  const { database, open, manifest, initial } = fixture(t);
  const native = nativeReader(manifest);
  let admitted = false;
  let gets = 0, posts = 0;
  const connection = open();
  const operator = createM4cProtectedCloudflareOperator({
    target: manifest.target, readerToken, claimDatabase: database, r2CreatedAt: native.create, clock: () => now,
    verifyNativeAdmission: ({ intentSha256, claimStore }) => {
      assert.match(claimStore, /claims\.sqlite$/);
      return { intentSha256: admitted ? intentSha256 : '0'.repeat(64), evidenceSha256: 'f'.repeat(64) };
    },
    getWriterToken: () => {
      gets++;
      assert.throws(() => connection.claim({ manifest, phase: 'predecessor', observation: initial, now }), /M4C_CLAIM_EXISTS/);
      return writerToken;
    },
    fetchImpl: protectedTransport(native, body => {
      posts++;
      const model = observeVersion({ body, intent: { request: { query: { deploy: true } } } }, initial, id(3));
      exposeNativeVersion(native, body, model, id(3));
      return jsonResponse(native.envelope({ id: id(3) }), 201);
    }),
  });
  t.after(() => operator.close());
  await assert.rejects(operator.submit({ manifest, phase: 'predecessor' }), /NATIVE_ADMISSION_REQUIRED/);
  assert.deepEqual([gets, posts], [0, 0]);
  admitted = true;
  assert.equal((await operator.submit({ manifest, phase: 'predecessor' })).versionId, id(3));
  assert.deepEqual([gets, posts], [1, 1]);
});

test('a native writer refusal preserves the claim and stops a repeat submission', async t => {
  const { database, manifest } = fixture(t);
  const native = nativeReader(manifest);
  let posts = 0;
  const operator = createM4cProtectedCloudflareOperator({
    target: manifest.target, readerToken, claimDatabase: database, r2CreatedAt: native.create, clock: () => now,
    verifyNativeAdmission: ({ intentSha256 }) => ({ intentSha256, evidenceSha256: 'f'.repeat(64) }),
    getWriterToken: () => writerToken,
    fetchImpl: protectedTransport(native, () => { posts++; return jsonResponse({ success: false }, 403); }),
  });
  t.after(() => operator.close());
  const input = { manifest, phase: 'predecessor' };
  await assert.rejects(operator.submit(input), /SUBMISSION_PROVIDER_STOP_RECONCILE_ONLY/);
  await assert.rejects(operator.submit(input), /M4C_CLAIM_EXISTS/);
  assert.equal(posts, 1);
});

test('native inventory stops on incomplete, public or changed provider evidence', async t => {
  const { manifest } = fixture(t);
  const partial = nativeReader(manifest);
  partial.responses.set(partial.worker + '/versions', partial.envelope([], { ...partial.page([], 10), total_count: 1 }));
  await assert.rejects(partial.readInventory(manifest.target), /INCOMPLETE_PAGE/);
  assert.equal(partial.calls.at(-1).path, partial.worker + '/versions');
  const exposed = nativeReader(manifest);
  exposed.responses.set(exposed.bucket + '/domains/managed', exposed.envelope({ enabled: true }));
  await assert.rejects(exposed.readInventory(manifest.target), /R2_PERIMETER/);
  const changed = nativeReader(manifest);
  let reads = 0;
  changed.responses.set(changed.routes, () => changed.envelope([{ script: ++reads === 1 ? 'other-worker' : manifest.target.workerName }]));
  await assert.rejects(changed.readInventory(manifest.target), /ROUTE_PERIMETER/);
});

function admissionFixture(t, change = {}) {
  const { database, manifest, initial } = fixture(t);
  const phase = 'predecessor';
  const bootstrapReceipt = { identities: {
    worker: { id: manifest.target.workerId, name: manifest.target.workerName },
    d1: { id: manifest.target.d1Id, name: manifest.target.d1Name },
    r2: { name: manifest.target.r2Name, jurisdiction: 'default', createdAt: '2026-12-12T08:50:00.000Z' },
  } };
  manifest.bootstrapReceiptSha256 = hashCanonical(bootstrapReceipt);
  const claim = prepareOperatorAbiStep({ manifest, phase, observation: initial, now });
  const workflow = '.github/workflows/core-cdv2-m4c-rehearsal.yml';
  const authority = {
    kind: 'PINO_CDV2_M4C_HOST_AUTHORITY_V1', operationId: manifest.operationId,
    manifestSha256: hashCanonical(manifest), decisionSha256: manifest.decisionSha256, sourceSha: manifest.sourceSha,
    controlSha: 'b'.repeat(40), ciRunId: 1, workflowId: 2, runId: 3, environment: 'fixture-m4c', environmentId: 4,
    branchRuleId: 5, claimStore: database, readerIdentitySha256: '1'.repeat(64), writerIdentitySha256: '2'.repeat(64),
    cleanupSha256: '3'.repeat(64), writerLeaseSha256: '4'.repeat(64), issuedAt: manifest.issuedAt, expiresAt: manifest.expiresAt,
  };
  const runner = {
    actions: true, repository: CONTROL.repo, repositoryId: CONTROL.repoId, ref: 'refs/heads/main',
    sha: authority.controlSha, workflowSha: authority.controlSha, workflowRef: CONTROL.repo + '/' + workflow + '@refs/heads/main',
    runId: authority.runId, attempt: 1, actor: CONTROL.founder, triggeringActor: CONTROL.founder,
    event: 'workflow_dispatch', operationId: authority.operationId, ...change.runner,
  };
  const repository = { id: CONTROL.repoId };
  const run = {
    id: 3, workflow_id: 2, run_attempt: 1, head_sha: authority.controlSha, head_branch: 'main',
    path: workflow, status: 'in_progress', event: 'workflow_dispatch', display_title: 'CDV2 M4C rehearsal ' + manifest.operationId,
    created_at: '2026-12-12T09:00:30Z', repository, head_repository: repository,
    actor: { login: CONTROL.founder }, triggering_actor: { login: CONTROL.founder },
  };
  const jobs = [
    'Fast feedback (lint, typecheck, reviewer boundary)', 'Core governance, migrations and typecheck',
    ...[1, 2, 3, 4].map(shard => 'Core Vitest shard ' + shard + '/4'), 'validate',
  ].map(name => ({ name, status: 'completed', conclusion: 'success' }));
  const native = new Map([
    ['/git/ref/heads/main', { object: { sha: authority.controlSha } }],
    ['/actions/runs/3', run],
    ['/actions/workflows/2/runs', { total_count: 1, workflow_runs: [run] }],
    ['/environments/fixture-m4c', {
      id: 4, name: authority.environment, can_admins_bypass: false,
      deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { login: CONTROL.founder } }] }],
    }],
    ['/environments/fixture-m4c/deployment-branch-policies', { total_count: 1, branch_policies: [{ id: 5, name: 'main', type: 'branch' }] }],
    ['/actions/runs/1', {
      id: 1, workflow_id: CONTROL.ciWorkflowId, run_attempt: 1, head_sha: authority.sourceSha, status: 'completed',
      conclusion: 'success', repository, head_repository: repository,
    }],
    ['/actions/runs/1/attempts/1/jobs', { total_count: jobs.length, jobs }],
    ...Object.entries(change.native ?? {}),
  ]);
  const calls = [];
  const readGitHub = request => {
    assert.equal(request.method, 'GET');
    const prefix = '/repos/' + CONTROL.repo;
    assert.ok(request.path.startsWith(prefix));
    const path = request.path.slice(prefix.length);
    calls.push(path);
    assert.ok(native.has(path), path);
    return native.get(path);
  };
  const readCustody = input => {
    calls.push('custody');
    assert.deepEqual(input.target, manifest.target);
    return {
      operationId: manifest.operationId, manifestSha256: authority.manifestSha256,
      intentSha256: input.intentSha256, claimStore: database,
      readerIdentitySha256: authority.readerIdentitySha256, writerIdentitySha256: authority.writerIdentitySha256,
      cleanupSha256: authority.cleanupSha256, writerLeaseSha256: authority.writerLeaseSha256,
      observedAt: now, providerStop: false, ...change.custody,
    };
  };
  const verify = createM4cNativeAdmissionVerifier({ authority, runner, clock: () => now, readGitHub, readCustody });
  return { calls, verify, bootstrapReceipt, authority, runner, native, initial, readGitHub, readCustody,
    input: { manifest, phase, intent: claim.intent, intentSha256: claim.intentSha256, claimStore: database },
  };
}

test('native admission binds the protected run, exact CI, credential roles, cleanup and lease to the intent', async t => {
  const { calls, verify, input } = admissionFixture(t);
  const evidence = await verify(input);
  assert.equal(evidence.intentSha256, input.intentSha256);
  assert.match(evidence.evidenceSha256, /^[a-f0-9]{64}$/);
  assert.equal(calls.length, 8);
  assert.equal(calls.at(-1), 'custody');
});

test('native admission stops a rerun, stale control source or claim-store substitution before custody', async t => {
  for (const [change, mutate, error] of [
    [{ runner: { attempt: 2 } }, x => x, /RUNNER_IDENTITY/],
    [{ native: { '/git/ref/heads/main': { object: { sha: '9'.repeat(40) } } } }, x => x, /CONTROL_HEAD_DRIFT/],
    [{}, x => ({ ...x, claimStore: x.claimStore + '.new' }), /NATIVE_EXACT_INTENT/],
  ]) {
    const { calls, verify, input } = admissionFixture(t, change);
    await assert.rejects(verify(mutate(input)), error);
    assert.ok(!calls.includes('custody'));
  }
});

test('native admission rejects provider STOP, a changed role, or a different intent after valid CI', async t => {
  for (const custody of [{ providerStop: true }, { readerIdentitySha256: '2'.repeat(64) }, { intentSha256: '0'.repeat(64) }]) {
    const { calls, verify, input } = admissionFixture(t, { custody });
    await assert.rejects(verify(input), /CUSTODY_DRIFT_OR_STOP/);
    assert.equal(calls.at(-1), 'custody');
  }
});

function runnerFixture(t, change = {}) {
  const f = admissionFixture(t, change);
  const native = nativeReader(f.input.manifest);
  const access = { reader: 0, writer: 0, post: 0 };
  const options = {
    manifest: f.input.manifest, bootstrapReceipt: f.bootstrapReceipt, authority: f.authority, runner: f.runner,
    claimDatabase: f.input.claimStore, clock: () => now, githubToken: 'fixture-github-read',
    readCustody: f.readCustody,
    getReaderToken: () => { access.reader++; return readerToken; },
    getWriterToken: () => { access.writer++; return writerToken; },
    githubFetch: (rawUrl, request) => {
      const url = new URL(rawUrl);
      assert.equal(url.origin, 'https://api.github.com');
      assert.equal(request.redirect, 'error');
      assert.equal(request.headers.Authorization, 'Bearer fixture-github-read');
      return jsonResponse(f.readGitHub({ method: request.method, path: url.pathname }));
    },
    cloudflareFetch: protectedTransport(native, body => {
      access.post++;
      assert.equal(f.calls.at(-1), 'custody');
      const model = observeVersion({ body, intent: { request: { query: { deploy: true } } } }, f.initial, id(3));
      exposeNativeVersion(native, body, model, id(3));
      return jsonResponse(native.envelope({ id: id(3) }), 201);
    }),
  };
  return { ...f, access, options, cloudflare: native };
}

test('the protected runner verifies bootstrap and native run before opening either Cloudflare credential', async t => {
  const denied = runnerFixture(t, { native: { '/git/ref/heads/main': { object: { sha: '9'.repeat(40) } } } });
  await assert.rejects(createM4cProtectedRunner(denied.options), /CONTROL_HEAD_DRIFT/);
  assert.deepEqual(denied.access, { reader: 0, writer: 0, post: 0 });
  const tampered = structuredClone(denied.options.bootstrapReceipt);
  tampered.identities.r2.createdAt = '2026-12-12T08:51:00.000Z';
  const callsBefore = denied.calls.length;
  await assert.rejects(createM4cProtectedRunner({ ...denied.options, bootstrapReceipt: tampered }), /BOOTSTRAP_RECEIPT_DRIFT/);
  assert.equal(denied.calls.length, callsBefore);
});

test('the composed runner rechecks the native run and custody before a single admitted effect', async t => {
  const { access, calls, options, native, authority } = runnerFixture(t);
  const runner = await createM4cProtectedRunner(options);
  t.after(() => runner.close());
  assert.deepEqual(access, { reader: 1, writer: 0, post: 0 });
  assert.ok(!calls.includes('custody'));
  native.set('/git/ref/heads/main', { object: { sha: '9'.repeat(40) } });
  await assert.rejects(runner.submit('predecessor'), /CONTROL_HEAD_DRIFT/);
  assert.deepEqual(access, { reader: 1, writer: 0, post: 0 });
  native.set('/git/ref/heads/main', { object: { sha: authority.controlSha } });
  assert.equal((await runner.submit('predecessor')).versionId, id(3));
  assert.deepEqual(access, { reader: 1, writer: 1, post: 1 });
});

function hostFixture(t) {
  const f = runnerFixture(t);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const { claimStoreIdentitySha256 } = identifyM4cClaimStore(f.options.claimDatabase);
  const admission = {
    manifest: f.options.manifest, bootstrapReceipt: f.bootstrapReceipt, authority: f.authority, claimStoreIdentitySha256,
  };
  const checkpoints = [];
  const options = {
    runner: f.runner, claimDatabase: f.options.claimDatabase, githubToken: f.options.githubToken,
    getReaderToken: f.options.getReaderToken, getWriterToken: f.options.getWriterToken,
    githubFetch: f.options.githubFetch, clock: f.options.clock,
    admission, trustedAdmissionSha256: hashCanonical(admission), custodyPublicKey: publicKey,
    readSignedCustody(request) {
      checkpoints.push(request.intentSha256);
      const payload = {
        kind: 'PINO_CDV2_M4C_SIGNED_CUSTODY_V1', claimStoreIdentitySha256: request.claimStoreIdentitySha256,
        evidence: f.readCustody(request),
      };
      const signature = sign(null, Buffer.from(canonicalJson(payload)), privateKey).toString('base64url');
      return { ...payload, signature };
    },
  };
  return { ...f, host: options, checkpoints };
}

test('the host checks its signed custody before credentials and records exactly three ordered native readbacks', async t => {
  const { host, cloudflare, initial, access, checkpoints } = hostFixture(t);
  const { getReaderToken } = host;
  host.getReaderToken = () => {
    assert.deepEqual(checkpoints, [null]);
    return getReaderToken();
  };
  let observation = initial;
  const deployFlags = [];
  host.cloudflareFetch = protectedTransport(cloudflare, (body, deploy) => {
    access.post++;
    assert.equal(checkpoints.length, access.post + 1);
    assert.match(checkpoints.at(-1), /^[a-f0-9]{64}$/);
    deployFlags.push(deploy);
    const versionId = id(access.post + 2);
    observation = observeVersion({ body, intent: { request: { query: { deploy } } } }, observation, versionId);
    exposeNativeVersion(cloudflare, body, observation, versionId);
    return jsonResponse(cloudflare.envelope({ id: versionId }), 201);
  }, true);
  const receipt = await runM4cProtectedHost(host);
  assert.deepEqual(deployFlags, [true, false, false]);
  assert.deepEqual(access, { reader: 1, writer: 3, post: 3 });
  assert.equal(receipt.status, 'M4C_READBACK_COMPLETE_CLEANUP_PENDING');
  assert.equal(receipt.releaseAuthorized, false);
  assert.deepEqual(receipt.readbacks.map(row => [row.phase, row.versionId, row.predecessorVersionId]),
    phases.map((phase, index) => [phase, id(index + 3), id(3)]));
});

test('the host rejects a changed admission, wrong signer or replaced journal before credentials open', async t => {
  const { host, access } = hostFixture(t);
  host.cloudflareFetch = () => assert.fail('An inadmissible host must not call Cloudflare');
  await assert.rejects(runM4cProtectedHost({ ...host, trustedAdmissionSha256: '0'.repeat(64) }), /HOST_ADMISSION_DIGEST/);
  const wrongKey = generateKeyPairSync('ed25519').publicKey;
  await assert.rejects(runM4cProtectedHost({ ...host, custodyPublicKey: wrongKey }), /HOST_CUSTODY_SIGNATURE/);
  const { readSignedCustody } = host;
  host.readSignedCustody = request => {
    const receipt = readSignedCustody(request);
    renameSync(host.claimDatabase, host.claimDatabase + '.original');
    initializeM4cSubmissionClaims(host.claimDatabase);
    return receipt;
  };
  await assert.rejects(runM4cProtectedHost(host), /HOST_CLAIM_STORE_DRIFT/);
  await assert.rejects(runM4cProtectedHost(host), /HOST_CLAIM_STORE_DRIFT/);
  assert.deepEqual(access, { reader: 0, writer: 0, post: 0 });
});

test('a replayed custody receipt cannot authorize a phase or open the writer', async t => {
  const { host, options, access } = hostFixture(t);
  const { readSignedCustody } = host;
  let preflight;
  host.readSignedCustody = request => {
    if (request.intentSha256 === null) preflight = readSignedCustody(request);
    return preflight;
  };
  host.cloudflareFetch = options.cloudflareFetch;
  await assert.rejects(runM4cProtectedHost(host), /CUSTODY_DRIFT_OR_STOP/);
  assert.deepEqual(access, { reader: 1, writer: 0, post: 0 });
});

test('the host stops after an unconfirmed send and a restart cannot send it again', async t => {
  const { host, cloudflare, access } = hostFixture(t);
  host.cloudflareFetch = protectedTransport(cloudflare, () => {
    access.post++;
    throw new Error('Fixture response was lost');
  });
  await assert.rejects(runM4cProtectedHost(host), /SUBMISSION_UNCONFIRMED_RECONCILE_ONLY/);
  await assert.rejects(runM4cProtectedHost(host), /M4C_CLAIM_EXISTS/);
  assert.deepEqual(access, { reader: 2, writer: 1, post: 1 });
});

test('the host fails before credentials if the native Founder reviewer is removed', async t => {
  const { host, native, authority, access } = hostFixture(t);
  native.get('/environments/' + authority.environment).protection_rules = [];
  await assert.rejects(runM4cProtectedHost(host), /NATIVE_REQUIRED_REVIEWER_DRIFT/);
  assert.deepEqual(access, { reader: 0, writer: 0, post: 0 });
});
