import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEvidenceGraph, isEvidenceConsumable } from './lib/evidence-invalidation-graph.mjs';

const baseline = {
  epoch: 'E1',
  identities: {
    candidate_sha: 'abc',
    target_main_sha: 'main1',
    provider_authority: 'token1'
  },
  evidence: [
    {
      id: 'CI_PASS',
      status: 'VALID',
      dependencies: [{type: 'identity', key: 'candidate_sha', value: 'abc'}]
    },
    {
      id: 'CONTRACT_PASS',
      status: 'VALID',
      dependencies: [
        {type: 'identity', key: 'candidate_sha', value: 'abc'},
        {type: 'identity', key: 'target_main_sha', value: 'main1'}
      ]
    },
    {
      id: 'MERGE_READY',
      status: 'VALID',
      dependencies: [
        {type: 'evidence', id: 'CI_PASS'},
        {type: 'evidence', id: 'CONTRACT_PASS'},
        {type: 'identity', key: 'target_main_sha', value: 'main1'}
      ]
    },
    {
      id: 'PROVIDER_AUTH',
      status: 'VALID',
      dependencies: [{type: 'identity', key: 'provider_authority', value: 'token1'}]
    },
    {
      id: 'DEPLOYMENT_PROOF',
      status: 'VALID',
      dependencies: [
        {type: 'evidence', id: 'PROVIDER_AUTH'},
        {type: 'identity', key: 'candidate_sha', value: 'abc'}
      ]
    }
  ]
};

const byId = (report, id) => report.evidence.find((record) => record.id === id);

test('solid baseline keeps exact-bound evidence valid', () => {
  const report = evaluateEvidenceGraph(baseline);
  assert.deepEqual(report.summary, {VALID: 5, STALE: 0, UNKNOWN: 0, ABSENT: 0});
  assert.equal(isEvidenceConsumable(report, 'MERGE_READY'), true);
});

test('candidate movement invalidates candidate-bound evidence transitively', () => {
  const report = evaluateEvidenceGraph({
    ...baseline,
    epoch: 'E2',
    previousIdentities: baseline.identities,
    identities: {...baseline.identities, candidate_sha: 'def'}
  });
  for (const id of ['CI_PASS', 'CONTRACT_PASS', 'MERGE_READY', 'DEPLOYMENT_PROOF']) {
    assert.equal(byId(report, id).effectiveStatus, 'STALE');
  }
  assert.equal(byId(report, 'PROVIDER_AUTH').effectiveStatus, 'VALID');
  assert.deepEqual(report.changedIdentities, [{key: 'candidate_sha', before: 'abc', after: 'def'}]);
});

test('target-main movement preserves unrelated evidence', () => {
  const report = evaluateEvidenceGraph({
    ...baseline,
    epoch: 'E2',
    identities: {...baseline.identities, target_main_sha: 'main2'}
  });
  assert.equal(byId(report, 'CI_PASS').effectiveStatus, 'VALID');
  assert.equal(byId(report, 'CONTRACT_PASS').effectiveStatus, 'STALE');
  assert.equal(byId(report, 'MERGE_READY').effectiveStatus, 'STALE');
  assert.equal(byId(report, 'PROVIDER_AUTH').effectiveStatus, 'VALID');
  assert.equal(byId(report, 'DEPLOYMENT_PROOF').effectiveStatus, 'VALID');
});

test('provider authority movement stays isolated from source evidence', () => {
  const report = evaluateEvidenceGraph({
    ...baseline,
    epoch: 'E2',
    identities: {...baseline.identities, provider_authority: 'token2'}
  });
  for (const id of ['CI_PASS', 'CONTRACT_PASS', 'MERGE_READY']) {
    assert.equal(byId(report, id).effectiveStatus, 'VALID');
  }
  assert.equal(byId(report, 'PROVIDER_AUTH').effectiveStatus, 'STALE');
  assert.equal(byId(report, 'DEPLOYMENT_PROOF').effectiveStatus, 'STALE');
});

test('missing identity fails closed as UNKNOWN and propagates', () => {
  const identities = {...baseline.identities};
  delete identities.provider_authority;
  const report = evaluateEvidenceGraph({...baseline, epoch: 'E2', identities});
  assert.equal(byId(report, 'PROVIDER_AUTH').effectiveStatus, 'UNKNOWN');
  assert.equal(byId(report, 'DEPLOYMENT_PROOF').effectiveStatus, 'UNKNOWN');
});

test('declared VALID evidence without bindings becomes UNKNOWN', () => {
  const report = evaluateEvidenceGraph({
    epoch: 'E1',
    identities: {candidate_sha: 'abc'},
    evidence: [{id: 'UNBOUND', status: 'VALID', dependencies: []}]
  });
  assert.equal(byId(report, 'UNBOUND').effectiveStatus, 'UNKNOWN');
  assert.deepEqual(byId(report, 'UNBOUND').reasons, ['UNBOUND_VALID_EVIDENCE']);
});

test('evidence dependency cycles fail closed', () => {
  const report = evaluateEvidenceGraph({
    epoch: 'E1',
    identities: {},
    evidence: [
      {id: 'A', status: 'VALID', dependencies: [{type: 'evidence', id: 'B'}]},
      {id: 'B', status: 'VALID', dependencies: [{type: 'evidence', id: 'A'}]}
    ]
  });
  assert.equal(byId(report, 'A').effectiveStatus, 'UNKNOWN');
  assert.equal(byId(report, 'B').effectiveStatus, 'UNKNOWN');
});

test('invalid graph schema is rejected before evaluation', () => {
  assert.throws(
    () => evaluateEvidenceGraph({...baseline, evidence: [baseline.evidence[0], baseline.evidence[0]]}),
    /EVIDENCE_ID_DUPLICATE:CI_PASS/
  );
});

test('report retains evidence provenance for bootstrap auditability', () => {
  const report = evaluateEvidenceGraph({
    epoch: 'E1',
    identities: {candidate_sha: 'abc'},
    evidence: [{
      id: 'CI_PASS',
      status: 'VALID',
      dependencies: [{type: 'identity', key: 'candidate_sha', value: 'abc'}],
      provenance: {source: 'ci-run.json', producer: 'github-actions'},
      producedAt: '2026-09-17T12:23:10Z'
    }]
  });
  assert.deepEqual(byId(report, 'CI_PASS').provenance, {source: 'ci-run.json', producer: 'github-actions'});
  assert.equal(byId(report, 'CI_PASS').producedAt, '2026-09-17T12:23:10Z');
});

test('malformed provenance fails closed before evaluation', () => {
  assert.throws(
    () => evaluateEvidenceGraph({...baseline, evidence: [{...baseline.evidence[0], provenance: 'opaque'}]}),
    /EVIDENCE_PROVENANCE_INVALID:CI_PASS/
  );
});
