import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hashBytes, hashCanonical } from './core-cd-v2-canonical.mjs';
import { m4BootstrapScope } from './core-cd-v2-m4-bootstrap.mjs';
import { initializeM4cSubmissionClaims, openM4cSubmissionClaims } from './core-cd-v2-m4c-submission-claim.mjs';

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
  const { database, open, manifest, initial } = fixture(t);
  const input = { manifest, phase: 'predecessor', observation: initial, now };
  const module = new URL('./core-cd-v2-m4c-submission-claim.mjs', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-'], {
    encoding: 'utf8',
    timeout: 5000,
    input: [
      'import { openM4cSubmissionClaims } from ' + JSON.stringify(module) + ';',
      'const store = openM4cSubmissionClaims(' + JSON.stringify(database) + ');',
      'const claim = store.claim(' + JSON.stringify(input) + ');',
      'process.exit(claim.sendable ? 1 : 23);',
    ].join('\n'),
  });
  assert.equal(child.status, 23, child.stderr);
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
