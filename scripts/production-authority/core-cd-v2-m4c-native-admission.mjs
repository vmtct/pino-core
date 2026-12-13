// PAP-2702: fail-closed native admission for an isolated M4C rehearsal.
// The protected host loads the admitted authority and supplies the native
// GitHub and custody readers. This module does not dispatch a workflow or
// access a Cloudflare token value.
import { check, digest, exactKeys, hashCanonical, positive, same, sha, uuid } from './core-cd-v2-canonical.mjs';
import { CONTROL } from './core-cd-v2-m4a-native-preflight.mjs';
import { prepareOperatorAbiStep } from './core-cd-v2-m4b-operator-abi.mjs';

const workflow = '.github/workflows/core-cdv2-m4c-rehearsal.yml';
const repository = '/repos/' + CONTROL.repo;
const jobNames = [
  'Fast feedback (lint, typecheck, reviewer boundary)',
  'Core governance, migrations and typecheck',
  ...[1, 2, 3, 4].map(shard => 'Core Vitest shard ' + shard + '/4'),
  'validate',
].sort();
const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export function verifyM4cCustodyEvidence(custody, { authority, intentSha256, claimStore, start, end }) {
  exactKeys(custody, [
    'operationId', 'manifestSha256', 'intentSha256', 'claimStore', 'readerIdentitySha256',
    'writerIdentitySha256', 'cleanupSha256', 'writerLeaseSha256', 'observedAt', 'providerStop',
  ], 'M4C_NATIVE_CUSTODY_SHAPE');
  check(custody.operationId === authority.operationId && custody.manifestSha256 === authority.manifestSha256 &&
    custody.intentSha256 === intentSha256 && custody.claimStore === claimStore &&
    custody.readerIdentitySha256 === authority.readerIdentitySha256 &&
    custody.writerIdentitySha256 === authority.writerIdentitySha256 && custody.cleanupSha256 === authority.cleanupSha256 &&
    custody.writerLeaseSha256 === authority.writerLeaseSha256 && custody.providerStop === false, 'M4C_NATIVE_CUSTODY_DRIFT_OR_STOP');
  check([start, end, custody.observedAt].every(iso) && start <= custody.observedAt && custody.observedAt <= end &&
    end < authority.expiresAt && Date.parse(end) - Date.parse(start) <= 120000, 'M4C_NATIVE_AUTHORITY_FRESHNESS');
}

export function createM4cNativeAdmissionVerifier({ authority, runner, readGitHub, readCustody, clock = () => new Date().toISOString() }) {
  const a = structuredClone(authority);
  const r = structuredClone(runner);
  exactKeys(a, [
    'kind', 'operationId', 'manifestSha256', 'decisionSha256', 'sourceSha', 'controlSha', 'ciRunId',
    'workflowId', 'runId', 'environment', 'environmentId', 'branchRuleId', 'claimStore',
    'readerIdentitySha256', 'writerIdentitySha256', 'cleanupSha256', 'writerLeaseSha256',
    'issuedAt', 'expiresAt',
  ], 'M4C_AUTHORITY_SHAPE');
  check(a.kind === 'PINO_CDV2_M4C_HOST_AUTHORITY_V1' && uuid(a.operationId) && sha(a.sourceSha) &&
    sha(a.controlSha) && [a.ciRunId, a.workflowId, a.runId, a.environmentId, a.branchRuleId].every(positive) &&
    [a.manifestSha256, a.decisionSha256, a.readerIdentitySha256, a.writerIdentitySha256, a.cleanupSha256,
      a.writerLeaseSha256].every(digest) && a.readerIdentitySha256 !== a.writerIdentitySha256 &&
    typeof a.environment === 'string' && /^[a-z0-9-]{1,80}$/.test(a.environment) &&
    typeof a.claimStore === 'string' && a.claimStore.length > 0, 'M4C_AUTHORITY_PINS');
  check(typeof readGitHub === 'function' && typeof readCustody === 'function' && typeof clock === 'function', 'M4C_NATIVE_AUTHORITY_IO');
  const title = 'CDV2 M4C rehearsal ' + a.operationId;
  const authoritySha256 = hashCanonical(a);

  function active(at) {
    check([at, a.issuedAt, a.expiresAt].every(iso) && a.issuedAt <= at && at < a.expiresAt &&
      Date.parse(a.expiresAt) - Date.parse(a.issuedAt) <= 3600000, 'M4C_AUTHORITY_WINDOW');
  }

  function validateRunner() {
    check(r?.actions === true && r.repository === CONTROL.repo && r.repositoryId === CONTROL.repoId &&
      r.ref === 'refs/heads/main' && r.sha === a.controlSha && r.workflowSha === a.controlSha &&
      r.workflowRef === CONTROL.repo + '/' + workflow + '@refs/heads/main' && r.runId === a.runId &&
      r.attempt === 1 && r.actor === CONTROL.founder && r.triggeringActor === CONTROL.founder &&
      r.event === 'workflow_dispatch' && r.operationId === a.operationId, 'M4C_PROTECTED_RUNNER_IDENTITY');
  }

  async function github(path, query = {}) {
    return readGitHub({ method: 'GET', path: repository + path, query });
  }

  function verifyScope(manifest, claimStore) {
    check(manifest?.operationId === a.operationId && manifest.sourceSha === a.sourceSha &&
      manifest.decisionSha256 === a.decisionSha256 && hashCanonical(manifest) === a.manifestSha256 &&
      claimStore === a.claimStore, 'M4C_NATIVE_EXACT_INTENT');
  }

  async function verifyRun({ manifest, claimStore }) {
    const start = clock();
    active(start);
    validateRunner();
    verifyScope(manifest, claimStore);
    const main = await github('/git/ref/heads/main');
    check(main?.object?.sha === a.controlSha, 'M4C_CONTROL_HEAD_DRIFT');
    const run = await github('/actions/runs/' + a.runId);
    check(run?.id === a.runId && run.workflow_id === a.workflowId && run.run_attempt === 1 &&
      run.head_sha === a.controlSha && run.head_branch === 'main' && run.path === workflow &&
      run.status === 'in_progress' && run.event === 'workflow_dispatch' && run.display_title === title &&
      Date.parse(run.created_at) >= Date.parse(a.issuedAt) && Date.parse(run.created_at) < Date.parse(a.expiresAt) &&
      run.repository?.id === CONTROL.repoId && run.head_repository?.id === CONTROL.repoId &&
      run.actor?.login === CONTROL.founder && run.triggering_actor?.login === CONTROL.founder, 'M4C_NATIVE_RUN_DRIFT');

    const runs = await github('/actions/workflows/' + a.workflowId + '/runs', {
      head_sha: a.controlSha, event: 'workflow_dispatch', created: '>=' + a.issuedAt, per_page: 100,
    });
    check(Array.isArray(runs?.workflow_runs) && runs.total_count === runs.workflow_runs.length &&
      runs.total_count <= 100, 'M4C_NATIVE_RUN_LIST_INCOMPLETE');
    const operationRuns = runs.workflow_runs.filter(row => row.display_title === title);
    check(operationRuns.length === 1 && operationRuns[0].id === a.runId &&
      operationRuns[0].run_attempt === 1, 'M4C_NATIVE_RUN_REPLAY');

    const environmentPath = '/environments/' + a.environment;
    const environment = await github(environmentPath);
    check(environment?.id === a.environmentId && environment.name === a.environment &&
      environment.can_admins_bypass === false && environment.deployment_branch_policy?.custom_branch_policies === true &&
      environment.deployment_branch_policy?.protected_branches === false, 'M4C_NATIVE_ENVIRONMENT_DRIFT');
    check(Array.isArray(environment.protection_rules), 'M4C_NATIVE_REQUIRED_REVIEWER_DRIFT');
    const reviewerRules = environment.protection_rules.filter(rule => rule?.type === 'required_reviewers');
    const reviewers = reviewerRules?.[0]?.reviewers;
    check(reviewerRules?.length === 1 && reviewers?.length === 1 &&
      reviewers[0].type === 'User' && reviewers[0].reviewer?.login === CONTROL.founder, 'M4C_NATIVE_REQUIRED_REVIEWER_DRIFT');
    const branches = await github(environmentPath + '/deployment-branch-policies', { per_page: 100 });
    const rule = branches?.branch_policies?.[0];
    check(branches?.total_count === 1 && Array.isArray(branches.branch_policies) && branches.branch_policies.length === 1 &&
      rule.id === a.branchRuleId && rule.name === 'main' && rule.type === 'branch', 'M4C_NATIVE_BRANCH_POLICY_DRIFT');

    const ci = await github('/actions/runs/' + a.ciRunId);
    check(ci?.id === a.ciRunId && ci.workflow_id === CONTROL.ciWorkflowId && ci.run_attempt === 1 &&
      ci.head_sha === a.sourceSha && ci.status === 'completed' && ci.conclusion === 'success' &&
      ci.repository?.id === CONTROL.repoId && ci.head_repository?.id === CONTROL.repoId, 'M4C_NATIVE_SOURCE_CI_DRIFT');
    const jobs = await github('/actions/runs/' + a.ciRunId + '/attempts/1/jobs', { per_page: 100 });
    check(jobs?.total_count === jobNames.length && jobs.jobs?.length === jobNames.length &&
      same(jobs.jobs.map(row => row.name).sort(), jobNames) &&
      jobs.jobs.every(row => row.status === 'completed' && row.conclusion === 'success'), 'M4C_NATIVE_SOURCE_JOBS_DRIFT');
    const end = clock();
    active(end);
    check(start <= end && Date.parse(end) - Date.parse(start) <= 120000, 'M4C_NATIVE_AUTHORITY_FRESHNESS');
    return start;
  }

  async function verifyNativeAdmission({ manifest, phase, intent, intentSha256, claimStore, observation }) {
    check(intent?.manifestSha256 === a.manifestSha256 && intent.phase === phase &&
      ['predecessor', 'distractor', 'candidate'].includes(phase) && digest(intentSha256) &&
      hashCanonical(intent) === intentSha256, 'M4C_NATIVE_EXACT_INTENT');
    const reconstructed = prepareOperatorAbiStep({ manifest, phase, observation, now: clock() });
    check(reconstructed.status === 'OPERATOR_ABI_REVIEW_ONLY' && reconstructed.intentSha256 === intentSha256 && same(reconstructed.intent, intent), 'M4C_NATIVE_EXACT_OBSERVATION');
    const start = await verifyRun({ manifest, claimStore });
    const custody = await readCustody({ operationId: a.operationId, manifestSha256: a.manifestSha256,
      intentSha256, target: structuredClone(manifest.target), claimStore, phase, intent: structuredClone(intent), observation: structuredClone(observation) });
    const end = clock();
    active(end);
    verifyM4cCustodyEvidence(custody, { authority: a, intentSha256, claimStore, start, end });
    return { intentSha256, evidenceSha256: hashCanonical({ authoritySha256, intentSha256, custody }) };
  }

  return Object.assign(verifyNativeAdmission, { verifyRun });
}
