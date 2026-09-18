import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMergeReadiness, PLT_MERGE_RETIREMENT_REASON } from './lib/merge-governance.mjs';

test('retired PLT-MERGE helper can never grant merge authority', () => {
  const result = evaluateMergeReadiness({
    candidateSha: 'abc',
    targetMainSha: 'main',
    mergeBaseSha: 'base',
    expectedHeadSha: 'abc',
    ci: { runId: 1, headSha: 'abc', conclusion: 'success' },
    audit: { verdict: 'PASS', p0: 0, p1: 0 },
    pr: { number: 1, headSha: 'abc', baseSha: 'main', mergeable: true },
    freshness: { clean: true },
  });
  assert.equal(result.state, 'RETIRED');
  assert.equal(result.mergeAllowed, false);
  assert.deepEqual(result.reasons, [PLT_MERGE_RETIREMENT_REASON]);
});

test('retired PLT-MERGE helper fails closed even with no input', () => {
  const result = evaluateMergeReadiness();
  assert.equal(result.state, 'RETIRED');
  assert.equal(result.mergeAllowed, false);
  assert.deepEqual(result.reasons, [PLT_MERGE_RETIREMENT_REASON]);
});
