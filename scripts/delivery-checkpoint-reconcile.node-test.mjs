import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCandidateCheckpointReconcile } from './lib/delivery-checkpoint-reconcile.mjs';

const feature = { featureCode: 'PLT-SYLLABUS', featureId: 'learning-syllabus-catalog', domain: 'PLATFORM' };
const epochs = { contracts: [{ id: 'feature-governance', epoch: 100 }, { id: 'schema', epoch: 57 }] };
const canonical = {
  schemaVersion: 1,
  ...feature,
  stage: 'LOCAL_INTEGRATED',
  contractEpochs: { 'feature-governance': 31, schema: 7 },
  delivery: { local: 'PASS' },
  evidence: [
    { gate: 'local', type: 'old', repo: 'pino-core', sourceSha: 'abc' },
    { gate: 'main', type: 'stable', repo: 'pino-core', historicalSourceSha: 'def' },
  ],
};

test('accepts epoch refresh plus sourceSha to historicalSourceSha only', () => {
  const candidate = structuredClone(canonical);
  candidate.contractEpochs = { 'feature-governance': 100, schema: 57 };
  candidate.evidence[0] = { gate: 'local', type: 'old', repo: 'pino-core', historicalSourceSha: 'abc' };
  const result = validateCandidateCheckpointReconcile({ canonical, candidate, feature, currentEpochs: epochs });
  assert.equal(result.ok, true);
});

test('rejects unrelated checkpoint metadata change', () => {
  const candidate = structuredClone(canonical);
  candidate.contractEpochs = { 'feature-governance': 100, schema: 57 };
  candidate.evidence[0] = { gate: 'local', type: 'old', repo: 'pino-core', historicalSourceSha: 'abc' };
  candidate.delivery.local = 'UNKNOWN';
  const result = validateCandidateCheckpointReconcile({ canonical, candidate, feature, currentEpochs: epochs });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'CHECKPOINT_UNRELATED_METADATA_CHANGED');
});

test('rejects candidate epoch snapshot that does not equal canonical current epochs', () => {
  const candidate = structuredClone(canonical);
  candidate.contractEpochs = { 'feature-governance': 100, schema: 58 };
  candidate.evidence[0] = { gate: 'local', type: 'old', repo: 'pino-core', historicalSourceSha: 'abc' };
  const result = validateCandidateCheckpointReconcile({ canonical, candidate, feature, currentEpochs: epochs });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'CHECKPOINT_EPOCH_SNAPSHOT_NOT_CURRENT');
});

test('allows append-only checkpoint evidence when caller proves it', () => {
  const candidate = structuredClone(canonical);
  candidate.contractEpochs = { 'feature-governance': 100, schema: 57 };
  candidate.evidence[0] = { gate: 'local', type: 'old', repo: 'pino-core', historicalSourceSha: 'abc' };
  candidate.evidence.push({ gate: 'local', type: 'reconcile', repo: 'pino-core', sourceSha: 'runtime-sha' });
  const result = validateCandidateCheckpointReconcile({ canonical, candidate, feature, currentEpochs: epochs, appendedEvidenceAllowed: (item) => item.sourceSha === 'runtime-sha' });
  assert.equal(result.ok, true);
});

test('rejects unproven appended checkpoint evidence', () => {
  const candidate = structuredClone(canonical);
  candidate.contractEpochs = { 'feature-governance': 100, schema: 57 };
  candidate.evidence[0] = { gate: 'local', type: 'old', repo: 'pino-core', historicalSourceSha: 'abc' };
  candidate.evidence.push({ gate: 'local', type: 'reconcile', repo: 'pino-core', sourceSha: 'runtime-sha' });
  const result = validateCandidateCheckpointReconcile({ canonical, candidate, feature, currentEpochs: epochs });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'CHECKPOINT_APPENDED_EVIDENCE_NOT_PROVEN:2');
});

test('allows proven repository binding refresh', () => {
  const candidate = structuredClone(canonical);
  candidate.contractEpochs = { 'feature-governance': 100, schema: 57 };
  candidate.evidence[0] = { gate: 'local', type: 'old', repo: 'pino-core', historicalSourceSha: 'abc' };
  candidate.repositories = { 'pino-core': { branch: 'dev/x', headSha: 'runtime', mainSha: 'main', baseMainSha: 'main' } };
  const result = validateCandidateCheckpointReconcile({ canonical, candidate, feature, currentEpochs: epochs, repositoryBindingAllowed: () => true });
  assert.equal(result.ok, true);
});

test('rejects unproven repository binding refresh', () => {
  const candidate = structuredClone(canonical);
  candidate.contractEpochs = { 'feature-governance': 100, schema: 57 };
  candidate.evidence[0] = { gate: 'local', type: 'old', repo: 'pino-core', historicalSourceSha: 'abc' };
  candidate.repositories = { 'pino-core': { branch: 'dev/x', headSha: 'runtime', mainSha: 'main', baseMainSha: 'main' } };
  const result = validateCandidateCheckpointReconcile({ canonical, candidate, feature, currentEpochs: epochs });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'CHECKPOINT_REPOSITORY_BINDING_NOT_PROVEN');
});
