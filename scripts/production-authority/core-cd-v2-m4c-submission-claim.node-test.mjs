import { once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { createM4cCustodyHttpsServer, createM4cCustodyHttpsClient, runM4cProtectedHostWithCustodyTransport } from './core-cd-v2-m4c-custody-transport.mjs';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify, X509Certificate } from 'node:crypto';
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
import { reviewM4cEffectivePermissions, initializeM4cCustodyCheckpoints, openM4cCustodyCheckpoints, createM4cCustodySigner, createM4cAccountPolicyMetadataReader } from './core-cd-v2-m4c-custody-signer.mjs';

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
  const track = conn => {
    connections.push(conn);
    return conn;
  };
  const open = () => track(openM4cSubmissionClaims(database));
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
  return { database, open, close, track, manifest, initial };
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
  const { database, open, track, manifest, initial } = fixture(t);
  const native = nativeReader(manifest);
  let admitted = false;
  let gets = 0, posts = 0;
  const connection = open();
  const operator = track(createM4cProtectedCloudflareOperator({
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
  }));
  await assert.rejects(operator.submit({ manifest, phase: 'predecessor' }), /NATIVE_ADMISSION_REQUIRED/);
  assert.deepEqual([gets, posts], [0, 0]);
  admitted = true;
  assert.equal((await operator.submit({ manifest, phase: 'predecessor' })).versionId, id(3));
  assert.deepEqual([gets, posts], [1, 1]);
});

test('a native writer refusal preserves the claim and stops a repeat submission', async t => {
  const { database, track, manifest } = fixture(t);
  const native = nativeReader(manifest);
  let posts = 0;
  const operator = track(createM4cProtectedCloudflareOperator({
    target: manifest.target, readerToken, claimDatabase: database, r2CreatedAt: native.create, clock: () => now,
    verifyNativeAdmission: ({ intentSha256 }) => ({ intentSha256, evidenceSha256: 'f'.repeat(64) }),
    getWriterToken: () => writerToken,
    fetchImpl: protectedTransport(native, () => { posts++; return jsonResponse({ success: false }, 403); }),
  }));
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
  const { database, track, manifest, initial } = fixture(t);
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
  return { calls, verify, bootstrapReceipt, authority, runner, native, initial, readGitHub, readCustody, track,
    input: { manifest, phase, intent: claim.intent, intentSha256: claim.intentSha256, claimStore: database, observation: initial },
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
  const { access, calls, options, native, authority, track } = runnerFixture(t);
  const runner = track(await createM4cProtectedRunner(options));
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

const accountPolicyScope='com.cloudflare.api.account';
const workerPolicyScope='com.cloudflare.edge.worker.script';
const zonePolicyScope='com.cloudflare.api.account.zone';
const custodyGroupCatalog=[
 ['Workers Metadata Read-Only',accountPolicyScope],
 ['D1 Metadata Read',accountPolicyScope],
 ['Workers R2 Storage Metadata Read',accountPolicyScope],
 ['Individual Workers Content Read-Only',workerPolicyScope],
 ['Zone Read',zonePolicyScope],
 ['Workers Routes Read',zonePolicyScope],
 ['Individual Workers Editor',workerPolicyScope]
].map(([name,scope],i)=>({name,id:(i+1).toString(16).repeat(32),scopes:[scope]}));

test('Founder custody signer checks exact native Worker selectors and independent inventory', async t=>{
 const f=hostFixture(t);
 const {host,initial,authority}=f;
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const target=host.admission.manifest.target, account=target.accountId, worker=target.workerId;
 const groupCatalog=structuredClone(custodyGroupCatalog);
 const policy=(indexes,resources)=>({effect:'allow',permission_groups:indexes.map(i=>groupCatalog[i]),resources});
 const zone='e'.repeat(32), expiresAt='2026-12-12T10:00:00.000Z';
 const token=(id,policies)=>({verified:{id,status:'active',expires_on:expiresAt},policy:{id,status:'active',expires_on:expiresAt,policies}});
 const accountKey=accountPolicyScope+'.'+account;
 const workerKey=workerPolicyScope+'.'+worker;
 const workerSelector={[accountKey]:{[workerKey]:'*'}};
 const reader=token('8'.repeat(32),[
   policy([0,1,2],{['com.cloudflare.api.account.'+account]:'*'}),policy([3],workerSelector),
   policy([4,5],{['com.cloudflare.api.account.zone.'+zone]:'*'})
 ]);
 const writer=token('9'.repeat(32),[policy([6],workerSelector)]);
 const permissionEvidence={reader,writer,groupCatalog,zoneIds:[zone]};
 const grants=reviewM4cEffectivePermissions({...permissionEvidence,target,now,expiresAt:authority.expiresAt});
 assert.equal(grants.hostedPermissionVerified,false);
 const used=structuredClone(permissionEvidence);
 used.reader.policy.last_used_on='2026-12-12T09:00:30Z';
 used.writer.policy.last_used_on='2026-12-12T09:00:40Z';
 used.reader.policy.policies.reverse();
 assert.deepEqual(reviewM4cEffectivePermissions({...used,target,now,expiresAt:authority.expiresAt}),grants);
 for(const resources of [
   {[accountKey]:'*'},
   {[accountKey+'.worker.'+worker]:'*'},
   {[accountKey]:{[workerPolicyScope+'.*']:'*'}},
   {[accountKey]:{[workerPolicyScope+'.'+id(3)]:'*'}},
   {[accountKey]:{[workerKey]:'*',[workerPolicyScope+'.'+id(3)]:'*'}},
   {[accountPolicyScope+'.'+'f'.repeat(32)]:{[workerKey]:'*'}},
 ]){
  assert.throws(()=>reviewM4cEffectivePermissions({...permissionEvidence,target,now,expiresAt:authority.expiresAt,
    writer:token('9'.repeat(32),[policy([6],resources)])}),/M4C_POLICY_RESOURCE_SCOPE/);
 }
 const wrongReader=structuredClone(permissionEvidence);
 wrongReader.reader.policy.policies[1].resources={[accountKey]:{[workerPolicyScope+'.*']:'*'}};
 assert.throws(()=>reviewM4cEffectivePermissions({...wrongReader,target,now,expiresAt:authority.expiresAt}),/M4C_READER_RESOURCE_SCOPE/);
 const wrongCatalog=structuredClone(permissionEvidence);
 wrongCatalog.groupCatalog[6].scopes=[workerPolicyScope,accountPolicyScope];
 assert.throws(()=>reviewM4cEffectivePermissions({...wrongCatalog,target,now,expiresAt:authority.expiresAt}),/M4C_POLICY_GROUP_CATALOG_SCOPE/);
 assert.throws(()=>reviewM4cEffectivePermissions({...permissionEvidence,target,now,expiresAt:authority.expiresAt,
   reader:token('8'.repeat(32),reader.policy.policies.slice(0,2))}),/M4C_READER_POLICY_COUNT/);
 const cleanupGrant={kind:'M4C_FOUNDER_CLEANUP_GRANT_V1',custodian:'FOUNDER',credentialIdentitySha256:'7'.repeat(64),target,
   operationId:authority.operationId,expiresAt,revocationIndependent:true,proofSha256:'6'.repeat(64)};
 const writerLease={kind:'M4C_EXCLUSIVE_WRITER_LEASE_V1',target,operationId:authority.operationId,leaseId:'fixture-exclusive',
   active:true,exclusive:true,expiresAt,proofSha256:'5'.repeat(64)};
 const a={...authority,readerIdentitySha256:grants.readerIdentitySha256,writerIdentitySha256:grants.writerIdentitySha256,
   cleanupSha256:hashCanonical(cleanupGrant),writerLeaseSha256:hashCanonical(writerLease)};
 const admission={...host.admission,authority:a};
 const dir=mkdtempSync(join(tmpdir(),'m4c-signer-fixture-')),db=join(dir,'custody.sqlite');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 initializeM4cCustodyCheckpoints(db);
 assert.throws(()=>initializeM4cCustodyCheckpoints(db),{code:'EEXIST'});
 let checkpoints=openM4cCustodyCheckpoints(db,a.claimStore);
 let inventory=initial, stopped=false, evidence=permissionEvidence;
 let issueOptions={admission,trustedAdmissionSha256:hashCanonical(admission),privateKey,clock:()=>now,
   readIndependentState:()=>({observedAt:now,claimStoreIdentitySha256:admission.claimStoreIdentitySha256,providerStop:stopped,
      permissionEvidence:evidence,cleanupGrant,writerLease,inventory})};
 let signer=createM4cCustodySigner({...issueOptions,checkpoints});
 const req={operationId:a.operationId,manifestSha256:a.manifestSha256,target,claimStore:a.claimStore,
  claimStoreIdentitySha256:admission.claimStoreIdentitySha256,phase:null,intent:null,intentSha256:null,observation:null};
 const plan=prepareOperatorAbiStep({manifest:admission.manifest,phase:'predecessor',observation:initial,now});
 const first={...req,phase:'predecessor',intent:plan.intent,intentSha256:plan.intentSha256,observation:initial};
 await assert.rejects(signer.issue(first),/OUT_OF_ORDER/);
 await assert.rejects(signer.issue({...req,target:{...target,workerId:'f'.repeat(32)}}),/REQUEST_DRIFT/);
 stopped=true;await assert.rejects(signer.issue(req),/STATE_DRIFT_OR_STOP/);stopped=false;
 evidence={...permissionEvidence,writer:token('9'.repeat(32),[policy([6],{['com.cloudflare.api.account.'+account]:'*'})])};
 await assert.rejects(signer.issue(req),/RESOURCE_SCOPE/);evidence=permissionEvidence;
 const envelope=await signer.issue(req),{signature,...payload}=envelope;
 assert.ok(verify(null,Buffer.from(canonicalJson(payload)),publicKey,Buffer.from(signature,'base64url')));
 await assert.rejects(signer.issue(req),/ALREADY_CLAIMED/);
 await assert.rejects(signer.issue({...first,intentSha256:'0'.repeat(64)}),/INTENT_OR_INVENTORY_DRIFT/);
 const phaseReceipt=await signer.issue(first);
 assert.equal(phaseReceipt.evidence.intentSha256,plan.intentSha256);
 checkpoints.close();checkpoints=openM4cCustodyCheckpoints(db,a.claimStore);
 try {
  signer=createM4cCustodySigner({...issueOptions,checkpoints});
  await assert.rejects(signer.issue(first),/ALREADY_CLAIMED/);
  inventory=observeVersion(plan,initial,id(3));
  const next=prepareOperatorAbiStep({manifest:admission.manifest,phase:'distractor',observation:inventory,now});
  const second={...req,phase:'distractor',intent:next.intent,intentSha256:next.intentSha256,observation:inventory};
  inventory={...inventory,perimeter:{...inventory.perimeter,workersDev:true}};
  await assert.rejects(signer.issue(second),/INDEPENDENT_INVENTORY/);
 }finally{checkpoints.close()}
});

// Minimal fixture-only X.509 construction using Node Crypto. Ephemeral keys
// stay in this process; no external tools, certificates, files or launch rights.
function fixtureTlsMaterials(){
 const der=(tag,...parts)=>{
  const body=Buffer.concat(parts);
  const size=body.length;
  const length=size<128?Buffer.from([size]):size<=255?Buffer.from([129,size]):Buffer.from([130,size>>8,size&255]);
  return Buffer.concat([Buffer.from([tag]),length,body]);
 };
 const seq=(...p)=>der(0x30,...p), oid=hex=>der(0x06,Buffer.from(hex,'hex'));
 const integer=n=>der(0x02,Buffer.from([n]));
 const bool=der(0x01,Buffer.from([255]));
 const oct=b=>der(0x04,b);
 const bits=(unused,b)=>der(0x03,Buffer.from([unused]),b);
 const name=cn=>seq(der(0x31,seq(oid('550403'),der(0x0c,Buffer.from(cn)))));
 const alg=seq(oid('2a8648ce3d040302')); // ECDSA with SHA-256
 const time=ms=>der(0x18,Buffer.from(new Date(ms).toISOString().replace(/[-:]/g,'').replace('T','').replace(/\.\d{3}Z$/,'Z')));
 const extension=(id,value,critical=false)=>seq(oid(id),...(critical?[bool]:[]),oct(value));
 const start=Date.now()-86400000,end=start+3*86400000;
 const caKeys=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const caName=name('PINO Offline Fixture CA');
 function cert(keys,subject,serial,usage){
  const extensions=[
   extension('551d13',usage==='ca'?seq(bool):seq(),true),
   extension('551d0f',usage==='ca'?bits(1,Buffer.from([0x06])):bits(7,Buffer.from([0x80])),true),
   ...(usage==='ca'?[]:[extension('551d25',seq(oid(usage==='server'?'2b06010505070301':'2b06010505070302')))]),
   ...(usage==='server'?[extension('551d11',seq(der(0x87,Buffer.from([127,0,0,1]))))]:[])
  ];
  const tbs=seq(der(0xa0,integer(2)),integer(serial),alg,caName,seq(time(start),time(end)),subject,
   keys.publicKey.export({type:'spki',format:'der'}),der(0xa3,seq(...extensions)));
  const signed=seq(tbs,alg,bits(0,sign('sha256',tbs,caKeys.privateKey)));
  return '-----BEGIN CERTIFICATE-----\n'+signed.toString('base64').match(/.{1,64}/g).join('\n')+'\n-----END CERTIFICATE-----\n';
 }
 const ca=cert(caKeys,caName,1,'ca');
 function leaf(cn,serial,usage){
  const keys=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  return {key:keys.privateKey.export({type:'pkcs8',format:'pem'}),cert:cert(keys,name(cn),serial,usage),ca};
 }
 return {serverTls:leaf('server',2,'server'),clientTls:leaf('client',3,'client'),otherTls:leaf('other',4,'client')};
}

async function createM4cTlsFixture(t,{admission,signer}){
 const {serverTls,clientTls,otherTls}=fixtureTlsMaterials();
 const certDigest=tls=>hashBytes(new X509Certificate(tls.cert).raw);
 const temporary=createNetServer();
 temporary.listen(0,'127.0.0.1');await once(temporary,'listening');
 const port=temporary.address().port;
 await new Promise((resolve,reject)=>temporary.close(e=>e?reject(e):resolve()));
 const trustedAdmissionSha256=hashCanonical(admission);
 const link={kind:'PINO_CDV2_M4C_CUSTODY_LINK_V1',admissionSha256:trustedAdmissionSha256,
    controlSha:admission.authority.controlSha,operationId:admission.authority.operationId,
    signerPublicKeySha256:hashBytes(signer.publicKey.export({type:'spki',format:'der'})),
    clientCertificateSha256:certDigest(clientTls),serverCertificateSha256:certDigest(serverTls),
    endpoint:'https://127.0.0.1:'+port+'/v1/m4c/custody'};
 const trustedLinkSha256=hashCanonical(link);
 const common={admission,trustedAdmissionSha256,link,trustedLinkSha256};
 const server=createM4cCustodyHttpsServer({...common,signer,tls:serverTls});
 server.listen(port,'127.0.0.1');await once(server,'listening');
 t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(()=>resolve());}));
 return {link,trustedLinkSha256,tls:clientTls,otherTls,certDigest,
   client:(changes={})=>createM4cCustodyHttpsClient({...common,custodyPublicKey:signer.publicKey,tls:clientTls,...changes})};
}

async function exerciseRealCustodyIssuer(t,overTls){
 const f=hostFixture(t),{host,cloudflare,initial,access,authority}=f;
 const target=host.admission.manifest.target,account=target.accountId,worker=target.workerId,zone='a'.repeat(32);
 const expiresAt='2026-12-12T10:00:00.000Z';
 const groupCatalog=structuredClone(custodyGroupCatalog);
 const policy=(groups,resources)=>({effect:'allow',resources,permission_groups:groups.map(i=>groupCatalog[i])});
 const token=(id,policies)=>({verified:{id,status:'active',expires_on:expiresAt},policy:{id,status:'active',expires_on:expiresAt,policies}});
 const workerSelector={[accountPolicyScope+'.'+account]:{[workerPolicyScope+'.'+worker]:'*'}};
 const permissionEvidence={groupCatalog,zoneIds:[zone],reader:token('8'.repeat(32),[
   policy([0,1,2],{['com.cloudflare.api.account.'+account]:'*'}),policy([3],workerSelector),policy([4,5],{['com.cloudflare.api.account.zone.'+zone]:'*'})]),
   writer:token('9'.repeat(32),[policy([6],workerSelector)])};
 const permissions=reviewM4cEffectivePermissions({...permissionEvidence,target,now,expiresAt:authority.expiresAt});
 const cleanupGrant={kind:'M4C_FOUNDER_CLEANUP_GRANT_V1',custodian:'FOUNDER',credentialIdentitySha256:'7'.repeat(64),target,
   operationId:authority.operationId,expiresAt,revocationIndependent:true,proofSha256:'6'.repeat(64)};
 const writerLease={kind:'M4C_EXCLUSIVE_WRITER_LEASE_V1',target,operationId:authority.operationId,leaseId:'fixture-exclusive',
   active:true,exclusive:true,expiresAt,proofSha256:'5'.repeat(64)};
 const a={...authority,readerIdentitySha256:permissions.readerIdentitySha256,writerIdentitySha256:permissions.writerIdentitySha256,
   cleanupSha256:hashCanonical(cleanupGrant),writerLeaseSha256:hashCanonical(writerLease)};
 const admission={...host.admission,authority:a}, admissionPin=hashCanonical(admission);
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const dir=mkdtempSync(join(tmpdir(),'m4c-independent-signer-fixture-')),db=join(dir,'custody.sqlite');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 initializeM4cCustodyCheckpoints(db);
 const checkpoints=openM4cCustodyCheckpoints(db,a.claimStore),signatures=[];
 const signer=createM4cCustodySigner({admission,trustedAdmissionSha256:admissionPin,privateKey,checkpoints,clock:()=>now,
  async readIndependentState(){return {observedAt:now,claimStoreIdentitySha256:admission.claimStoreIdentitySha256,providerStop:false,
   permissionEvidence,cleanupGrant,writerLease,inventory:await cloudflare.readInventory(target)};}});
 let observation=initial;
 const deploys=[];
 const wired={...host,admission,trustedAdmissionSha256:admissionPin,custodyPublicKey:publicKey,
  async readSignedCustody(q){const receipt=await signer.issue(q);signatures.push(q.phase);return receipt;},
  cloudflareFetch:protectedTransport(cloudflare,(body,deploy)=>{
   access.post++;deploys.push(deploy);
   const versionId=id(access.post+2);
   observation=observeVersion({body,intent:{request:{query:{deploy}}}},observation,versionId);
   exposeNativeVersion(cloudflare,body,observation,versionId);
   return jsonResponse(cloudflare.envelope({id:versionId}),201);
  },true)};
 try {
  let run=()=>runM4cProtectedHost(wired);
  if(overTls){
   const transport=await createM4cTlsFixture(t,{admission,signer:{publicKey,async issue(q){
     const receipt=await signer.issue(q);signatures.push(q.phase);return receipt;
   }}});
   const transportHost={...wired}; delete transportHost.readSignedCustody;
   run=()=>runM4cProtectedHostWithCustodyTransport({host:transportHost,...transport});
  }
  const result=await run();
  assert.deepEqual(signatures,[null,'predecessor','distractor','candidate']);
  assert.deepEqual(deploys,[true,false,false]);
  assert.deepEqual(access,{reader:1,writer:3,post:3});
  assert.equal(result.status,'M4C_READBACK_COMPLETE_CLEANUP_PENDING');
  assert.equal(result.releaseAuthorized,false);
  await assert.rejects(run(),overTls?/M4C_LINK_STOP_RECONCILE_ONLY/:/INDEPENDENT_INVENTORY|ALREADY_CLAIMED/);
  assert.equal(access.post,3);
 }finally{checkpoints.close()}
}

test('real custody issuer composes with the protected host for three exact synthetic effects', t=>exerciseRealCustodyIssuer(t,false));
test('real custody issuer over mutually authenticated TLS composes for exactly three synthetic effects', t=>exerciseRealCustodyIssuer(t,true));

test('custody transport rejects wrong peer pins, drift, and replay without opening provider credentials',async t=>{
 const f=hostFixture(t),{host,access}=f;
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const admission=host.admission;
 let issued=0;
 const signer={publicKey,async issue(q){
  issued++;
  const payload={kind:'PINO_CDV2_M4C_SIGNED_CUSTODY_V1',
   claimStoreIdentitySha256:q.claimStoreIdentitySha256,evidence:f.readCustody(q)};
  return {...payload,signature:sign(null,Buffer.from(canonicalJson(payload)),privateKey).toString('base64url')};
 }};
 const tls=await createM4cTlsFixture(t,{admission,signer});
 const q={operationId:admission.authority.operationId,manifestSha256:admission.authority.manifestSha256,
   intentSha256:null,target:admission.manifest.target,claimStore:admission.authority.claimStore,
   claimStoreIdentitySha256:admission.claimStoreIdentitySha256,phase:null,intent:null,observation:null};
 const badServer={...tls.link,serverCertificateSha256:'0'.repeat(64)};
 let c=tls.client({link:badServer,trustedLinkSha256:hashCanonical(badServer)});
 await assert.rejects(c(q),/STOP_RECONCILE_ONLY/);await assert.rejects(c(q),/M4C_LINK_STOPPED/);
 const badClient={...tls.link,clientCertificateSha256:tls.certDigest(tls.otherTls)};
 c=tls.client({link:badClient,trustedLinkSha256:hashCanonical(badClient),tls:tls.otherTls});
 await assert.rejects(c(q),/STOP_RECONCILE_ONLY/);
 c=tls.client();await assert.rejects(c({...q,operationId:id(999)}),/STOP_RECONCILE_ONLY/);
 c=tls.client();await assert.rejects(c({...q,phase:'candidate'}),/STOP_RECONCILE_ONLY/);
 assert.equal(issued,0);
 assert.throws(()=>tls.client({trustedLinkSha256:'0'.repeat(64)}),/LINK_PIN_DRIFT/);
 assert.throws(()=>tls.client({custodyPublicKey:generateKeyPairSync('ed25519').publicKey}),/LINK_PIN_DRIFT/);
 assert.throws(()=>runM4cProtectedHostWithCustodyTransport({host,...tls}),/NO_CALLBACK_FALLBACK/);
 c=tls.client();
 const r=await c(q);assert.equal(r.evidence.operationId,q.operationId);
 await assert.rejects(c(q),/STOP_RECONCILE_ONLY/);await assert.rejects(c(q),/M4C_LINK_STOPPED/);
 assert.equal(issued,1);
 assert.deepEqual(access,{reader:0,writer:0,post:0});
});

test('Founder policy metadata reader pins all GETs to the account and stops after denial', async()=>{
 const accountId='7'.repeat(32),readerId='8'.repeat(32),writerId='9'.repeat(32),calls=[];
 const groupCatalog=[{id:'a'.repeat(32),name:'Individual Workers Editor',scopes:[workerPolicyScope]}];
 const transport=(url,request)=>{
  calls.push({url,method:request.method,redirect:request.redirect});
  assert.equal(request.headers.Authorization,'Bearer fixture-policy-read');
  const last=url.split('/').at(-1);
  return jsonResponse({success:true,errors:[],result:last==='permission_groups'?groupCatalog:{id:last,status:'active'}});
 };
 const config={accountId,policyReadToken:'fixture-policy-read',readerId,writerId,fetchImpl:transport};
 assert.throws(()=>createM4cAccountPolicyMetadataReader({...config,accountId:accountId+'/tokens'}),/M4C_POLICY_READ_CONFIGURATION/);
 assert.equal(calls.length,0);
 const read=createM4cAccountPolicyMetadataReader(config);
 const evidence=await read();
 assert.equal(evidence.reader.id,readerId);
 assert.equal(evidence.writer.id,writerId);
 assert.equal(canonicalJson(evidence.groupCatalog),canonicalJson(groupCatalog));
 const root='https://api.cloudflare.com/client/v4/accounts/'+accountId+'/tokens/';
 assert.deepEqual(calls.map(c=>c.url),[readerId,writerId,'permission_groups'].map(path=>root+path));
 assert.ok(calls.every(c=>c.method==='GET'&&c.redirect==='error'));
 let denied=0;
 const blocked=createM4cAccountPolicyMetadataReader({...config,
   fetchImpl:()=>{denied++;return jsonResponse({success:false,errors:[]},403)}});
 await assert.rejects(blocked(),/M4C_POLICY_PROVIDER_STOP/);
 await assert.rejects(blocked(),/M4C_POLICY_READ_STOPPED/);
 assert.equal(denied,1);
});
