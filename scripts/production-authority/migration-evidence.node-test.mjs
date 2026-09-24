import test from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintGitTree } from './migration-evidence-fingerprint.mjs';
import { createCarryForwardEvidence, createExactEvidence, assertEvidenceStable } from './migration-evidence.mjs';

const candidate = 'b'.repeat(40);
const parent = 'a'.repeat(40);
const authority = {
  schemaVersion: 1,
  authorityKind: 'MIGRATION_EXECUTION',
  status: 'PASS',
  candidateSha: parent,
  workflow: 'core-production-migration-0090.yml',
  workflowId: 77,
  runId: 101,
  runAttempt: 1,
  migrateJobId: 501,
};
const tree = {
  tree: [
    { path: 'migrations/0090_membership_contractual_end.sql', type: 'blob', mode: '100644', sha: '1'.repeat(40) },
    { path: 'scripts/prod-migration-0090.mjs', type: 'blob', mode: '100644', sha: '2'.repeat(40) },
    { path: 'src/index.ts', type: 'blob', mode: '100644', sha: '3'.repeat(40) },
  ],
};

test('fingerprint ignores unrelated runtime files and is deterministic', () => {
  const a = fingerprintGitTree(tree);
  const b = fingerprintGitTree({ tree: [...tree.tree].reverse() });
  assert.equal(a.fingerprint, b.fingerprint);
  assert.equal(a.entryCount, 2);
  const changedRuntime = structuredClone(tree);
  changedRuntime.tree[2].sha = '4'.repeat(40);
  assert.equal(fingerprintGitTree(changedRuntime).fingerprint, a.fingerprint);
});

test('fingerprint changes when migration material changes', () => {
  const a = fingerprintGitTree(tree);
  const changed = structuredClone(tree);
  changed.tree[0].sha = '5'.repeat(40);
  assert.notEqual(fingerprintGitTree(changed).fingerprint, a.fingerprint);
});

test('exact evidence remains exact-SHA bound', () => {
  const exactAuthority = { ...authority, candidateSha: candidate };
  const evidence = createExactEvidence({ candidate, dependencyFingerprint: 'f'.repeat(64), authority: exactAuthority });
  assert.equal(evidence.evidenceMode, 'EXACT_SHA');
  assert.equal(evidence.evidenceSourceSha, candidate);
});

test('carry-forward requires first parent, equal fingerprint, and zero current effective attempts', () => {
  const evidence = createCarryForwardEvidence({
    candidate,
    candidateCommit: { sha: candidate, parents: [{ sha: parent }] },
    candidateFingerprint: 'f'.repeat(64),
    sourceFingerprint: 'f'.repeat(64),
    sourceAuthority: authority,
    currentEffectiveRuns: { runIds: [] },
  });
  assert.equal(evidence.evidenceMode, 'CARRIED_FORWARD');
  assert.equal(evidence.evidenceSourceSha, parent);
  assert.equal(evidence.candidateSha, candidate);
});

test('carry-forward fails closed on changed dependency, non-parent source, or current effective run', () => {
  const base = {
    candidate,
    candidateCommit: { sha: candidate, parents: [{ sha: parent }] },
    candidateFingerprint: 'f'.repeat(64),
    sourceFingerprint: 'f'.repeat(64),
    sourceAuthority: authority,
    currentEffectiveRuns: { runIds: [] },
  };
  assert.throws(() => createCarryForwardEvidence({ ...base, sourceFingerprint: 'e'.repeat(64) }), /fingerprint changed/i);
  assert.throws(() => createCarryForwardEvidence({ ...base, candidateCommit: { sha: candidate, parents: [{ sha: 'c'.repeat(40) }] } }), /first parent/i);
  assert.throws(() => createCarryForwardEvidence({ ...base, currentEffectiveRuns: { runIds: [999] } }), /effective migration attempt/i);
});

test('pre-promotion comparison rejects evidence identity drift', () => {
  const evidence = createCarryForwardEvidence({
    candidate,
    candidateCommit: { sha: candidate, parents: [{ sha: parent }] },
    candidateFingerprint: 'f'.repeat(64),
    sourceFingerprint: 'f'.repeat(64),
    sourceAuthority: authority,
    currentEffectiveRuns: { runIds: [] },
  });
  assert.equal(assertEvidenceStable(evidence, structuredClone(evidence)).runId, 101);
  assert.throws(() => assertEvidenceStable({ ...evidence, runId: 102 }, evidence), /runId/);
});
