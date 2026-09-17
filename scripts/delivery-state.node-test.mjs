import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evaluateDeliveryState, resolveCanonicalReleaseContext } from './lib/delivery-state.mjs';

const riskPolicy = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../docs/release-risk-policy.json'), 'utf8')
);
const featureRegistry = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../docs/features/feature-registry.json'), 'utf8')
);

const greenMerge = {
  candidateSha: 'abc',
  targetMainSha: 'main1',
  mergeBaseSha: 'base1',
  expectedHeadSha: 'abc',
  ci: {runId: 1058, headSha: 'abc', conclusion: 'success'},
  audit: {
    fingerprint: 'audit-fp',
    contextTrusted: true,
    verdict: 'PASS',
    p0: 0,
    p1: 0,
    candidateSha: 'abc',
    mainSha: 'main1',
    mergeBaseSha: 'base1',
    staleReasons: []
  },
  pr: {number: 499, headSha: 'abc', baseSha: 'main1', mergeable: true},
  freshness: {clean: true, candidateSha: 'abc', targetMainSha: 'main1', mergeBaseSha: 'base1'}
};

const identities = {
  candidate_sha: 'abc',
  merged_main_sha: 'merged1',
  artifact_id: 'artifact1',
  pre_release_version: 'prod0',
  promoted_version: 'prod1'
};

const evidence = [
  {
    id: 'MERGED_COMPOSITION',
    status: 'VALID',
    dependencies: [{type: 'identity', key: 'merged_main_sha', value: 'merged1'}]
  },
  {
    id: 'RELEASE_AUTHORIZATION',
    status: 'VALID',
    dependencies: [{type: 'identity', key: 'artifact_id', value: 'artifact1'}]
  },
  {
    id: 'EXACT_ARTIFACT',
    status: 'VALID',
    dependencies: [
      {type: 'identity', key: 'candidate_sha', value: 'abc'},
      {type: 'identity', key: 'artifact_id', value: 'artifact1'}
    ]
  },
  {
    id: 'CI_PASS',
    status: 'VALID',
    dependencies: [{type: 'identity', key: 'candidate_sha', value: 'abc'}]
  },
  {
    id: 'SPEC_CODE_TEST_REVIEW',
    status: 'VALID',
    dependencies: [{type: 'identity', key: 'candidate_sha', value: 'abc'}]
  },
  {
    id: 'PRODUCTION_ROLLBACK_READY',
    status: 'VALID',
    dependencies: [{type: 'identity', key: 'pre_release_version', value: 'prod0'}]
  },
  {
    id: 'CONTROLLED_PROMOTION',
    status: 'ABSENT',
    dependencies: [
      {type: 'identity', key: 'artifact_id', value: 'artifact1'},
      {type: 'identity', key: 'promoted_version', value: 'prod1'}
    ]
  },
  {
    id: 'PRODUCTION_SMOKE',
    status: 'ABSENT',
    dependencies: [
      {type: 'evidence', id: 'CONTROLLED_PROMOTION'},
      {type: 'identity', key: 'promoted_version', value: 'prod1'}
    ]
  }
];
function classAInput(overrides = {}) {
  return {
    epoch: 'E1',
    identities: structuredClone(identities),
    merge: structuredClone(greenMerge),
    release: {
      riskClass: 'A',
      riskPolicy: structuredClone(riskPolicy),
      evidence: structuredClone(evidence)
    },
    ...overrides
  };
}

function replaceEvidence(records, id, patch) {
  return records.map((record) => record.id === id ? {...record, ...patch} : record);
}

test('shadow delivery state can be release-ready before promotion and smoke', () => {
  const report = evaluateDeliveryState(classAInput());
  assert.equal(report.mode, 'SHADOW_READ_ONLY');
  assert.equal(report.authority, 'PRODUCTION_RC_ONLY');
  assert.equal(report.merge.evaluated, false);
  assert.equal(report.merge.authority, 'PRODUCTION_MERGE_GATE');
  assert.equal(report.release.readyCandidate, true);
  assert.equal(report.release.completeCandidate, false);
  assert.equal(report.stageCandidate, 'RELEASE_READY_CANDIDATE');
  assert.ok(report.release.completionBlockers.includes(
    'REQUIRED_POST_RELEASE_EVIDENCE_NOT_VALID:CONTROLLED_PROMOTION'
  ));
  assert.ok(report.release.completionBlockers.includes(
    'REQUIRED_POST_RELEASE_EVIDENCE_NOT_VALID:PRODUCTION_SMOKE'
  ));
});

test('legacy merge evidence never recreates a merge-ready projection', () => {
  const input = classAInput();
  input.release.evidence = input.release.evidence.filter((record) => record.id !== 'RELEASE_AUTHORIZATION');
  const report = evaluateDeliveryState(input);
  assert.equal(report.merge.evaluated, false);
  assert.equal(report.merge.authority, 'PRODUCTION_MERGE_GATE');
  assert.equal(report.stageCandidate, 'EVIDENCE_ONLY');
  assert.equal(Object.hasOwn(report.merge, 'readyCandidate'), false);
});

test('promotion plus production smoke yields release-complete candidate', () => {
  let completed = replaceEvidence(evidence, 'CONTROLLED_PROMOTION', {status: 'VALID'});
  completed = replaceEvidence(completed, 'PRODUCTION_SMOKE', {status: 'VALID'});
  const report = evaluateDeliveryState(classAInput({
    release: {...classAInput().release, evidence: completed}
  }));
  assert.equal(report.release.readyCandidate, true);
  assert.equal(report.release.completeCandidate, true);
  assert.equal(report.stageCandidate, 'RELEASE_COMPLETE_CANDIDATE');
});

test('candidate movement invalidates only candidate-bound release evidence', () => {
  const moved = classAInput();
  moved.epoch = 'E2';
  moved.previousIdentities = structuredClone(identities);
  moved.identities.candidate_sha = 'def';
  const report = evaluateDeliveryState(moved);
  assert.equal(report.release.readyCandidate, false);
  assert.ok(report.release.readinessBlockers.includes(
    'REQUIRED_PRE_RELEASE_EVIDENCE_NOT_VALID:EXACT_ARTIFACT'
  ));
  assert.ok(report.release.readinessBlockers.includes(
    'REQUIRED_PRE_RELEASE_EVIDENCE_NOT_VALID:CI_PASS'
  ));
  assert.equal(
    report.evidenceGraph.evidence.find((item) => item.id === 'PRODUCTION_ROLLBACK_READY').effectiveStatus,
    'VALID'
  );
});

test('artifact movement invalidates exact artifact and release authorization', () => {
  const moved = classAInput();
  moved.epoch = 'E2';
  moved.previousIdentities = structuredClone(identities);
  moved.identities.artifact_id = 'artifact2';
  const report = evaluateDeliveryState(moved);
  assert.equal(report.release.readyCandidate, false);
  assert.ok(report.release.readinessBlockers.includes(
    'RELEASE_AUTHORIZATION_EVIDENCE_NOT_VALID:RELEASE_AUTHORIZATION'
  ));
  assert.ok(report.release.readinessBlockers.includes(
    'REQUIRED_PRE_RELEASE_EVIDENCE_NOT_VALID:EXACT_ARTIFACT'
  ));
});

test('Class C required staging evidence fails closed when absent', () => {
  const input = classAInput();
  input.release.riskClass = 'C';
  const report = evaluateDeliveryState(input);
  assert.equal(report.release.readyCandidate, false);
  assert.ok(report.release.readinessBlockers.includes(
    'REQUIRED_PRE_RELEASE_EVIDENCE_NOT_VALID:FULL_STAGING_E2E'
  ));
  assert.ok(report.release.readinessBlockers.includes(
    'REQUIRED_PRE_RELEASE_EVIDENCE_NOT_VALID:PRODUCTION_PREFLIGHT'
  ));
});

test('caller cannot weaken canonical Class C evidence requirements', () => {
  const input = classAInput();
  input.release.riskClass = 'C';
  input.release.requiredEvidence = [];
  const report = evaluateDeliveryState(input);
  assert.ok(report.release.requiredEvidence.includes('FULL_STAGING_E2E'));
  assert.ok(report.release.requiredEvidence.includes('PRODUCTION_PREFLIGHT'));
  assert.equal(report.release.readyCandidate, false);
});

test('malformed release risk policy fails closed before projection', () => {
  const input = classAInput();
  input.release.riskPolicy.defaultRiskClass = 'A';
  assert.throws(() => evaluateDeliveryState(input), /RELEASE_RISK_POLICY_INVALID/);
});

test('canonical release context derives Class C from registry without caller risk authority', () => {
  const canonical = resolveCanonicalReleaseContext({
    featureCode: 'WFM-ONB',
    registry: featureRegistry,
    riskPolicy
  });
  assert.equal(canonical.riskClass, 'C');
  assert.equal(canonical.classificationSource, 'EXPLICIT');
  const report = evaluateDeliveryState({
    ...classAInput(),
    release: {
      ...classAInput().release,
      riskClass: 'A',
      requiredEvidence: [],
      ...canonical
    }
  });
  assert.equal(report.release.riskClass, 'C');
  assert.ok(report.release.requiredEvidence.includes('FULL_STAGING_E2E'));
  assert.ok(report.release.requiredEvidence.includes('PRODUCTION_PREFLIGHT'));
});

test('invalid or missing risk class never becomes release-ready', () => {
  const input = classAInput();
  input.release.riskClass = 'D';
  const report = evaluateDeliveryState(input);
  assert.equal(report.release.readyCandidate, false);
  assert.ok(report.release.readinessBlockers.includes('RELEASE_RISK_CLASS_MISSING_OR_INVALID'));
});
