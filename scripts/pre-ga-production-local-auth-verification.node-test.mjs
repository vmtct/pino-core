import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseGitHubJsonPreservingIds, selectLatestSuccessfulResetAuthority } from './latest-pre-ga-production-reset-authority.mjs';

const workflow = readFileSync(new URL('../.github/workflows/pre-ga-production-local-auth-verification.yml', import.meta.url), 'utf8');
const resetWorkflow = readFileSync(new URL('../.github/workflows/pre-ga-production-reset.yml', import.meta.url), 'utf8');
const verifier = readFileSync(new URL('./pre-ga-production-verifier-worker.mjs', import.meta.url), 'utf8');
const config = readFileSync(new URL('./pre-ga-production-verification.wrangler.jsonc', import.meta.url), 'utf8');
const retired = readFileSync(new URL('../.github/workflows/prod-e4-staff-first-login-readonly-probe.yml', import.meta.url), 'utf8');
const watchdog = readFileSync(new URL('../.github/workflows/pre-ga-recovery-watchdog.yml', import.meta.url), 'utf8');
const releaseAuthority = readFileSync(new URL('./assert-canonical-release-authority.sh', import.meta.url), 'utf8');
const crossRepoFence = readFileSync(new URL('./assert-no-team-production-mutation.sh', import.meta.url), 'utf8');

const releaseAuthorityPath = fileURLToPath(new URL('./assert-canonical-release-authority.sh', import.meta.url));

function authorityRun(selectedRun, workflowRuns, issueBody = 'immutable approval', authorizedIssueBody = issueBody, requestedIssue = '746', receiptRunId = selectedRun.id, receiptExtra = '') {
  const issue = { state: 'open', user: { login: 'vmtct' }, title: '[GPT] Core production release', body: issueBody };
  const authHash = createHash('sha256').update(authorizedIssueBody).digest('hex');
  const deploymentId = '11111111-1111-4111-8111-111111111111';
  const comments = [[{ user: { login: 'github-actions[bot]' }, created_at: '2026-09-17T00:00:00Z', body: `CORE_PRODUCTION_RELEASE: **PASS**\n- Core source: ${selectedRun.head_sha}\n- Deployment ID: ${deploymentId}\n- Workflow run: ${receiptRunId}\n- Workflow attempt: 1\n- Authorization body hash: ${authHash}${receiptExtra}` }]];
  const mock = String.raw`gh() {
    case "$*" in
      *"/comments"*) printf '%s' "$MOCK_COMMENTS" ;;
      *"/actions/workflows/"*) printf '%s' "$MOCK_PAGES" ;;
      *"/actions/runs/"*) printf '%s' "$MOCK_RUN" ;;
      *"/issues/"*) printf '%s' "$MOCK_ISSUE" ;;
      *) return 99 ;;
    esac
  }
  export -f gh
  bash "$@"`;
  return spawnSync('bash', ['-c', mock, 'authority-test', releaseAuthorityPath, 'vmtct/pino-core', 'core-production-release.yml', String(selectedRun.id), requestedIssue, selectedRun.head_sha, deploymentId, issue.title, 'CORE_PRODUCTION_RELEASE', 'Core production release #'], {
    encoding: 'utf8',
    env: { ...process.env, MOCK_RUN: JSON.stringify(selectedRun), MOCK_PAGES: JSON.stringify([{ workflow_runs: workflowRuns }]), MOCK_ISSUE: JSON.stringify(issue), MOCK_COMMENTS: JSON.stringify(comments) },
  });
}

test('PRE_GA verifier is lifecycle, reset, exact-head and exact-serving fenced', () => {
  for (const token of [
    '/issues/600', 'PRE_GA_RESETTABLE', 'PRE_GA production reset #',
    'CORE_DEPLOYMENT_ID', 'TEAM_DEPLOYMENT_ID', 'WEB_DEPLOYMENT_ID',
    'Core main changed during verification', 'Team main changed during verification',
    'Web main changed during verification', 'pino-core-production',
  ]) assert.ok(workflow.includes(token), token);
  assert.match(workflow, /Required local-auth verification secret binding/);
  assert.match(workflow, /Terminal exact-head and serving-identity attestation/);
});

test('verifier uses canonical local-password registration and minimal role authority only', () => {
  for (const token of [
    'https://join.pinohouse.art/api/staff-registration',
    'staff.profile.view_self', 'staff.schedule.view_self',
    '/api/staff-auth/login', '/api/staff-auth/logout',
    'workforce/staff-registration-requests', 'access/users/status',
    'fixtureTerminalState: "SUSPENDED"',
  ]) assert.ok(verifier.includes(token), token);
  assert.doesNotMatch(verifier, /cloudflare_access|external.?identity/i);
  assert.doesNotMatch(verifier, /D1Database|wrangler d1|INSERT INTO|UPDATE access_|DELETE FROM/i);
  assert.doesNotMatch(verifier, /ONBOARD_STAFF_WITH_ACCESS|PROVISION_ACCESS_FOR_STAFF/);
});

test('remote verifier has no production ingress and D1 evidence is read-only', () => {
  assert.match(config, /"binding": "TEAM"/);
  assert.match(config, /"service": "pino-team-os"/);
  assert.match(config, /"remote": true/);
  assert.doesNotMatch(config, /routes|workers_dev|custom_domain/i);
  assert.match(workflow, /CLOUDFLARE_D1_READ_TOKEN/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN/);
  assert.match(workflow, /changed_db==false/);
  assert.match(workflow, /changes==0/);
});

test('historical metadata-only first-login probe is retired fail-closed', () => {
  assert.match(retired, /RETIRED_FAIL_CLOSED/);
  assert.match(retired, /cannot prove a production local-password login/);
  assert.doesNotMatch(retired, /CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN/);
  assert.doesNotMatch(retired, /EXPECTED_EMAIL_SHA256/);
});

test('PRE_GA verification cleans synthetic residue and is superseded by LIVE_DURABLE', () => {
  assert.match(verifier, /Superseded synthetic PRE_GA verification attempt/);
  assert.match(verifier, /staff-registration-requests\/\$\{request\.id\}\/reject/);
  assert.match(workflow, /synthetic_pending_count==0/);
  assert.match(workflow, /synthetic_active_staff_count==0/);
  assert.match(workflow, /synthetic_active_access_count==0/);
  assert.ok((workflow.match(/Production is explicitly \*\*LIVE_DURABLE\*\*/g) ?? []).length >= 3);
});
test('reset completion is serialized against verifier authority use', () => {
  const sharedProductionLock = /concurrency:\n\s+group: pino-core-production\n\s+cancel-in-progress: false/;
  assert.match(workflow, sharedProductionLock);
  assert.match(resetWorkflow, sharedProductionLock);
});

test('remediation-induced lifecycle, reset-job, and ambiguous-approval gaps stay closed', () => {
  assert.ok((workflow.match(/\.state=="open" and \.user\.login=="vmtct"/g) ?? []).length >= 3);
  assert.ok((workflow.match(/Current production data is disposable\/mock\./g) ?? []).length >= 3);
  assert.match(workflow, /\.path=="\.github\/workflows\/pre-ga-production-reset\.yml"/);
  assert.match(workflow, /\.repository\.full_name=="vmtct\/pino-core"/);
  assert.doesNotMatch(workflow, /\.name=="PRE_GA Production Reset"/);
  assert.match(workflow, /reset_display=.*display_title/);
  assert.match(workflow, /PRE_GA production reset #\(\[1-9\]\[0-9\]\*\) @/);
  assert.match(workflow, /reset_jobs=/);
  assert.match(workflow, /\.name=="reset" and \.status=="completed" and \.conclusion=="success"/);
  assert.match(workflow, /\.run_attempt==1/);
  assert.match(workflow, /PRE_GA production reset #/);
  assert.match(workflow, /latest_reset_id/);
  assert.match(workflow, /actions\/runs\/\$\{reset_run\}\/attempts\/1/);
  assert.equal((workflow.match(/latest-pre-ga-production-reset-authority\.mjs/g) ?? []).length, 3, 'reset lineage helper must be re-attested at admission, pre-mutation, and terminal PASS');
  assert.match(workflow, /immutable attempt-1 authority/);
  assert.match(workflow, /Selected production reset run was superseded before fixture mutation/);
  assert.match(workflow, /Selected production reset run was superseded before terminal PASS/);
  const preMutationResetAt = workflow.indexOf('Selected production reset run was superseded before fixture mutation');
  const fixtureMutationAt = workflow.indexOf('http://127.0.0.1:8791/run');
  const terminalResetAt = workflow.indexOf('Selected production reset run was superseded before terminal PASS');
  const terminalPassAt = workflow.indexOf('PRE_GA_PRODUCTION_LOCAL_AUTH_VERIFICATION: **PASS**');
  assert.ok(preMutationResetAt > 0 && fixtureMutationAt > preMutationResetAt, 'reset lineage re-attestation must precede fixture mutation');
  assert.ok(terminalResetAt > fixtureMutationAt && terminalPassAt > terminalResetAt, 'reset lineage re-attestation must precede terminal PASS');
  assert.match(workflow, /PRE_GA_PRODUCTION_RESET: \*\*RECOVERY_ARMED\*\*/);
  assert.match(workflow, /Newest production reset terminal receipt is not PASS for selected reset run/);
  assert.match(workflow, /Production reset PASS does not post-date durable recovery arming/);
  assert.ok((verifier.match(/cleanupPriorFixtures\(env, founder\.cookie\)/g) ?? []).length >= 2);
  assert.match(verifier, /PRE_GA_VERIFY_CLEANUP_FAILED/);
});

test('production reset supersession stays monotonic after a successful run is rerun', async () => {
  const sha = 'd'.repeat(40);
  const identity = (id, createdAt) => ({
    id,
    repository: { full_name: 'vmtct/pino-core' },
    head_sha: sha,
    event: 'issues',
    actor: { login: 'vmtct' },
    triggering_actor: { login: 'vmtct' },
    path: '.github/workflows/pre-ga-production-reset.yml',
    display_title: 'PRE_GA production reset #' + id + ' @ ' + sha,
    created_at: createdAt,
  });
  const r1 = { ...identity(101, '2026-09-18T00:00:00Z'), run_attempt: 1, status: 'completed', conclusion: 'success' };
  const r2Attempt1 = { ...identity(202, '2026-09-18T00:10:00Z'), run_attempt: 1, status: 'completed', conclusion: 'success' };
  const r2TopLevelAfterRerunFailure = { ...identity(202, '2026-09-18T00:10:00Z'), run_attempt: 2, status: 'completed', conclusion: 'failure', updated_at: '2026-09-18T01:00:00Z' };
  const attempts = new Map([[101, r1], [202, r2Attempt1]]);
  const selected = await selectLatestSuccessfulResetAuthority({
    pages: [{ workflow_runs: [r1, r2TopLevelAfterRerunFailure] }],
    sha,
    loadAttemptOne: async (id) => attempts.get(Number(id)),
  });
  assert.equal(selected, '202', 'R2 must remain latest successful authority after its rerun fails; R1 must never resurrect');

  const r2TopLevelRerunByOtherActor = {
    ...r2TopLevelAfterRerunFailure,
    triggering_actor: { login: 'other-maintainer' },
  };
  const selectedAfterOtherActorRerun = await selectLatestSuccessfulResetAuthority({
    pages: [{ workflow_runs: [r1, r2TopLevelRerunByOtherActor] }],
    sha,
    loadAttemptOne: async (id) => attempts.get(Number(id)),
  });
  assert.equal(selectedAfterOtherActorRerun, '202', 'mutable top-level triggering_actor from a rerun must not resurrect older R1');

  const queuedR3 = { ...identity(303, '2026-09-18T00:20:00Z'), run_attempt: 1, status: 'queued', conclusion: null };
  attempts.set(303, queuedR3);
  const selectedWithQueuedNewer = await selectLatestSuccessfulResetAuthority({
    pages: [{ workflow_runs: [r1, r2TopLevelAfterRerunFailure, queuedR3] }],
    sha,
    loadAttemptOne: async (id) => attempts.get(Number(id)),
  });
  assert.equal(selectedWithQueuedNewer, '202', 'a merely queued newer reset must not supersede the latest successful reset authority');

  await assert.rejects(
    () => selectLatestSuccessfulResetAuthority({
      pages: [{ workflow_runs: [r1, { ...identity(404, undefined), run_attempt: 1, status: 'queued', conclusion: null }] }],
      sha,
      loadAttemptOne: async (id) => attempts.get(Number(id)),
    }),
    /RESET_AUTHORITY_CREATED_AT_INVALID:404/,
    'canonical-looking runs with malformed ordering time must fail closed instead of silently yielding older authority',
  );

  await assert.rejects(
    () => selectLatestSuccessfulResetAuthority({
      pages: [{ workflow_runs: [r1, { ...identity(505, '2026-09-18T00:30:00Z'), id: null, run_attempt: 1, status: 'queued', conclusion: null }] }],
      sha,
      loadAttemptOne: async (id) => attempts.get(Number(id)),
    }),
    /RESET_AUTHORITY_RUN_ID_INVALID/,
    'canonical-looking runs with malformed run identity must fail closed',
  );

  await assert.rejects(
    () => selectLatestSuccessfulResetAuthority({
      pages: [{ workflow_runs: [r1, r2TopLevelAfterRerunFailure] }],
      sha,
      loadAttemptOne: async (id) => Number(id) === 202 ? { ...r2Attempt1, id: 999 } : r1,
    }),
    /RESET_AUTHORITY_ATTEMPT_ID_MISMATCH:202/,
    'attempt-1 readback must bind to the exact enumerated run identity',
  );

  await assert.rejects(
    () => selectLatestSuccessfulResetAuthority({
      pages: [{ workflow_runs: [r1, { ...identity(606, '2026-09-18T00:00:00.500Z'), run_attempt: 1, status: 'completed', conclusion: 'success' }] }],
      sha,
      loadAttemptOne: async (id) => id === '606' ? { ...identity('606', '2026-09-18T00:00:00.500Z'), run_attempt: 1, status: 'completed', conclusion: 'success' } : r1,
    }),
    /RESET_AUTHORITY_CREATED_AT_INVALID:606/,
    'fractional provider timestamps are rejected fail-closed rather than lexically misordered',
  );

  await assert.rejects(
    () => selectLatestSuccessfulResetAuthority({
      pages: [{ workflow_runs: [{ ...identity(707, '2026-02-30T00:00:00Z'), run_attempt: 1, status: 'completed', conclusion: 'success' }] }],
      sha,
      loadAttemptOne: async () => null,
    }),
    /RESET_AUTHORITY_CREATED_AT_INVALID:707/,
    'nonexistent calendar dates must fail canonical timestamp round-trip validation',
  );

  await assert.rejects(
    () => selectLatestSuccessfulResetAuthority({
      pages: [{ workflow_runs: [{ ...identity(808, '2026-09-18T00:40:00Z'), id: 9007199254740992, run_attempt: 1, status: 'completed', conclusion: 'success' }] }],
      sha,
      loadAttemptOne: async () => null,
    }),
    /RESET_AUTHORITY_RUN_ID_INVALID/,
    'unsafe numeric run IDs must fail closed instead of relying on rounded IEEE-754 identity',
  );

  const preserved = parseGitHubJsonPreservingIds('{"workflow_runs":[{"id":9007199254740993,"repository":{"id":1332939115}}]}');
  assert.equal(preserved.workflow_runs[0].id, '9007199254740993', 'raw GitHub run IDs must be preserved before JSON numeric decoding');
  assert.equal(preserved.workflow_runs[0].repository.id, '1332939115', 'nested id fields are preserved as exact decimal strings');
});

test('hard-kill recovery is durable outside the local-auth runner', () => {
  assert.match(verifier, /"\/prepare", "\/run", "\/recover"/);
  assert.match(verifier, /baselineIntakeEnabled/);
  assert.match(verifier, /cleanupPriorFixtures\(env, founder\.cookie\)/);
  assert.match(workflow, /PRE_GA_PRODUCTION_LOCAL_AUTH_VERIFICATION: \*\*RECOVERY_ARMED\*\*/);
  const armedAt = workflow.indexOf('PRE_GA_PRODUCTION_LOCAL_AUTH_VERIFICATION: **RECOVERY_ARMED**');
  const runAt = workflow.indexOf('http://127.0.0.1:8791/run');
  assert.ok(armedAt > 0 && runAt > armedAt, 'durable recovery receipt must precede fixture mutation');
  assert.match(watchdog, /workflow_run:/);
  assert.match(watchdog, /PRE_GA Production Local Auth Verification/);
  assert.match(watchdog, /WATCHDOG_RECOVERED/);
  assert.match(watchdog, /127\.0\.0\.1:8791\/recover/);
  assert.match(watchdog, /Team serving deployment drifted/);
  assert.match(watchdog, /assert-no-team-production-mutation\.sh/);
  assert.match(watchdog, /overlap_clear/);
  assert.match(crossRepoFence, /team-runtime-production-release\.yml/);
  assert.match(crossRepoFence, /production-release-recovery-watchdog\.yml/);
});

test('terminal verifier requires exact canonical releases and supersedes older attempts', () => {
  for (const token of ['CORE_RELEASE_ISSUE','CORE_RELEASE_RUN_ID','TEAM_RELEASE_ISSUE','TEAM_RELEASE_RUN_ID','WEB_RELEASE_ISSUE','WEB_RELEASE_RUN_ID']) assert.ok(workflow.includes(token), token);
  assert.ok((workflow.match(/assert-canonical-release-authority\.sh/g) ?? []).length >= 6);
  assert.match(workflow, /Verifier authority is one-shot/);
  assert.match(workflow, /Verifier run was superseded by a newer same-SHA attempt/);
  assert.match(workflow, /Verifier run: \$\{GITHUB_RUN_ID\}/);
  assert.match(releaseAuthority, /run_attempt==1/);
  assert.match(releaseAuthority, /\.conclusion!=\"skipped\"/);
  assert.match(releaseAuthority, /Selected .* run is superseded|superseded by a newer same-SHA attempt/);
  assert.match(releaseAuthority, /unique_field 'Deployment ID'/);
  assert.ok(releaseAuthority.includes(String.raw`gsub("\\\\n"; "\n")`));
});
test('release authority selector ignores only skipped newer runs', () => {
  const sha = 'a'.repeat(40);
  const baseRun = { id: 1, head_sha: sha, path: '.github/workflows/core-production-release.yml', event: 'issues', run_attempt: 1, status: 'completed', conclusion: 'success', actor: { login: 'vmtct' }, triggering_actor: { login: 'vmtct' }, display_title: `Core production release #746 @ ${sha}`, created_at: '2026-09-17T00:00:00Z', updated_at: '2026-09-17T00:00:00Z' };
  const skipped = { ...baseRun, id: 2, conclusion: 'skipped', display_title: `Core production release #751 @ ${sha}`, created_at: '2026-09-17T01:00:00Z', updated_at: '2026-09-17T01:00:00Z' };
  assert.equal(authorityRun(baseRun, [baseRun, skipped]).status, 0, 'newer skipped issue event must not supersede canonical release');
  for (const conclusion of [null, 'failure', 'cancelled', 'timed_out', 'action_required', 'stale', 'success', 'neutral', 'startup_failure']) {
    const newer = { ...baseRun, id: 3, status: conclusion === null ? 'in_progress' : 'completed', conclusion, display_title: `Core production release #752 @ ${sha}`, created_at: '2026-09-17T02:00:00Z', updated_at: '2026-09-17T02:00:00Z' };
    assert.notEqual(authorityRun(baseRun, [baseRun, newer]).status, 0, `newer ${conclusion ?? 'in_progress'} run must supersede`);
  }
  assert.notEqual(authorityRun(skipped, [skipped]).status, 0, 'selected skipped run must never satisfy canonical authority');
});

test('release authority binds the selected run to the exact issue and receipt run id', () => {
  const sha = 'c'.repeat(40);
  const run = { id: 123, head_sha: sha, path: '.github/workflows/core-production-release.yml', event: 'issues', run_attempt: 1, status: 'completed', conclusion: 'success', actor: { login: 'vmtct' }, triggering_actor: { login: 'vmtct' }, display_title: `Core production release #746 @ ${sha}`, created_at: '2026-09-17T02:30:00Z', updated_at: '2026-09-17T02:30:00Z' };
  assert.equal(authorityRun(run, [run]).status, 0, 'exact issue and exact receipt run must satisfy authority');
  assert.notEqual(authorityRun(run, [run], 'immutable approval', 'immutable approval', '999').status, 0, 'selected run from another issue must reject');
  assert.notEqual(authorityRun(run, [run], 'immutable approval', 'immutable approval', '746', 1234).status, 0, 'receipt run substring must not satisfy exact selected run');
  assert.notEqual(authorityRun(run, [run], 'immutable approval', 'immutable approval', '746', 123, '\n- Workflow run: 123').status, 0, 'duplicate receipt run fields must reject');
});

test('release authority body hash preserves exact trailing-newline bytes', () => {
  const sha = 'b'.repeat(40);
  const run = { id: 4, head_sha: sha, path: '.github/workflows/core-production-release.yml', event: 'issues', run_attempt: 1, status: 'completed', conclusion: 'success', actor: { login: 'vmtct' }, triggering_actor: { login: 'vmtct' }, display_title: `Core production release #746 @ ${sha}`, created_at: '2026-09-17T03:00:00Z', updated_at: '2026-09-17T03:00:00Z' };
  assert.equal(authorityRun(run, [run], 'immutable approval\n', 'immutable approval\n').status, 0, 'unchanged newline-terminated authorization must remain valid');
  assert.notEqual(authorityRun(run, [run], 'immutable approval\n', 'immutable approval').status, 0, 'appending one newline after PASS must invalidate authority');
  assert.notEqual(authorityRun(run, [run], 'immutable approval\n\n', 'immutable approval').status, 0, 'appending multiple newlines after PASS must invalidate authority');
  assert.notEqual(authorityRun(run, [run], 'immutable approval', 'immutable approval\n').status, 0, 'removing a trailing newline after PASS must invalidate authority');
});

test('PRE_GA verifier checks out exact event source before repository authority scripts', () => {
  const checkout = workflow.indexOf('- name: Check out event-pinned Core verification source');
  const firstAuthority = workflow.indexOf('bash scripts/assert-canonical-release-authority.sh');
  assert.ok(checkout >= 0 && checkout < firstAuthority, 'event-pinned checkout must precede repository helper execution');
  assert.match(workflow, /GITHUB_SHA,,.*core_sha,,.*Verifier workflow source SHA does not match requested Core SHA/);
});
