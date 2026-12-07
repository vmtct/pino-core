import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {requireCleanTargetContext} from './greenfield-hosted-clean-target.mjs';
import {GREENFIELD_POST_BOOTSTRAP_STATE,GREENFIELD_POST_REHEARSAL_V2_STATE} from './greenfield-provider-observer.mjs';
import {readGreenfieldSingleReviewZip} from './greenfield-release-artifact-review.mjs';

const repo = 'vmtct/pino-core';
const repoId = 1332939115;
const actor = 'vmtct';
const actorId = 56582243;
const file = 'core-greenfield-clean-cutover-preflight.yml';
const workflow = '.github/workflows/' + file;
const postBootstrapMode = 'REVIEW_POST_BOOTSTRAP_TARGET_ONLY';
const postRehearsalMode = 'REVIEW_POST_REHEARSAL_V2_TARGET_ONLY';
const member = 'greenfield-clean-target.json';
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const authority = Object.freeze({
  releaseAuthorized: false,
  deployable: false,
  providerMutationAuthorized: false,
  providerEvidenceVerified: false,
  rollbackAuthorized: false,
  reopenAuthorized: false,
  deleteAuthorized: false,
  legacyNonAccessVerified: false,
  continuousIsolationVerified: false,
});
const positive = value => Number.isSafeInteger(value) && value > 0;
const hash = value => createHash('sha256').update(value).digest('hex');
const check = (condition, reason) => { if (!condition) throw Error(reason); };
const success = record => record?.status === 'completed' && record.conclusion === 'success';
const repository = record => record?.id === repoId && record.full_name === repo;
const founder = record => record?.id === actorId && record.login === actor;

function reviewRun(api, sourceSha, runId) {
  const definition = api('actions/workflows/' + file);
  const run = api('actions/runs/' + runId);
  check(positive(definition?.id) && definition.path === workflow && definition.state === 'active', 'SNAPSHOT_WORKFLOW_INVALID');
  check(run?.id === runId && run.workflow_id === definition.id && run.path === workflow &&
    run.head_sha === sourceSha && run.head_branch === 'main' && run.event === 'workflow_dispatch' &&
    repository(run.repository) && repository(run.head_repository) && founder(run.actor) &&
    founder(run.triggering_actor) && run.run_attempt === 1 && success(run), 'SNAPSHOT_RUN_INVALID');
  const jobs = api('actions/runs/' + runId + '/attempts/1/jobs?per_page=100');
  const job = jobs?.jobs?.[0];
  const required = [
    'Verify exact source before credential use',
    'Collect bounded fresh target snapshot',
    'Verify exact source after observation',
    'Run actions/upload-artifact@v4',
  ];
  check(jobs?.total_count === 1 && jobs.jobs?.length === 1 && job?.name === 'target-snapshot' &&
    job.run_id === runId && job.run_attempt === 1 && job.head_sha === sourceSha && success(job) &&
    Array.isArray(job.steps) && job.steps.every(success) &&
    required.every(name => job.steps.filter(step => step.name === name).length === 1), 'SNAPSHOT_JOB_INVALID');
  return run;
}

function reviewArchive(api, run, pin, archive, now) {
  const {sourceSha, runId, artifactId, archiveSha256} = pin;
  const list = api('actions/runs/' + runId + '/artifacts?per_page=100');
  const artifact = api('actions/artifacts/' + artifactId);
  const refs = {id: runId, repository_id: repoId, head_repository_id: repoId, head_branch: 'main', head_sha: sourceSha};
  check(list?.total_count === 1 && list.artifacts?.length === 1, 'SNAPSHOT_ARTIFACT_SET_INVALID');
  const listed = list.artifacts[0];
  const archiveDigest = 'sha256:' + archiveSha256;
  for (const item of [artifact, listed]) {
    check(item?.id === artifactId && item.name === 'greenfield-clean-target-' + runId + '-1' &&
      item.expired === false && item.size_in_bytes === archive.length && item.digest === archiveDigest &&
      Object.entries(refs).every(([key, value]) => item.workflow_run?.[key] === value), 'SNAPSHOT_ARTIFACT_INVALID');
  }
  const started = Date.parse(run.created_at);
  const completed = Date.parse(run.updated_at);
  const created = Date.parse(artifact.created_at);
  const expires = Date.parse(artifact.expires_at);
  check([started, completed, created, expires].every(Number.isFinite) &&
    started <= created && created <= completed && completed <= now && now < expires &&
    listed.created_at === artifact.created_at && listed.expires_at === artifact.expires_at, 'SNAPSHOT_ARTIFACT_TIME_INVALID');
  check(hash(archive) === archiveSha256, 'SNAPSHOT_ARCHIVE_DIGEST_INVALID');
  const receipt = JSON.parse(readGreenfieldSingleReviewZip(archive, member).toString('utf8'));
  const {evidenceHash, ...payload} = receipt;
  check(evidenceHash === hash(JSON.stringify(payload)), 'SNAPSHOT_EVIDENCE_HASH_INVALID');
  const observed = Date.parse(payload.observedAt);
  check(Number.isFinite(observed) && started <= observed && observed <= created, 'SNAPSHOT_OBSERVATION_TIME_INVALID');
  return receipt;
}

// Intended for a caller with independently pinned inputs and a trusted GitHub read transport.
export function reviewGreenfieldPostBootstrapSnapshot({pin, api, archive, now = Date.now()} = {}) {
  try {
    const {sourceSha, runId, artifactId, archiveSha256, candidateDbId, stagingRunId, migrationNames, candidateState = GREENFIELD_POST_BOOTSTRAP_STATE} = pin ?? {};
    const v2 = candidateState === GREENFIELD_POST_REHEARSAL_V2_STATE;
    check(v2 || candidateState === GREENFIELD_POST_BOOTSTRAP_STATE, 'SNAPSHOT_INPUT_INVALID');
    const mode = v2 ? postRehearsalMode : postBootstrapMode;
    check(sha.test(sourceSha ?? '') && positive(runId) && positive(artifactId) &&
      digest.test(archiveSha256 ?? '') && uuid.test(candidateDbId ?? '') && positive(stagingRunId) &&
      Array.isArray(migrationNames) && migrationNames.length > 0 &&
      migrationNames.every(name => typeof name === 'string' && /^\d{4}_[A-Za-z0-9_]+\.sql$/.test(name)) &&
      new Set(migrationNames).size === migrationNames.length &&
      typeof api === 'function' && Number.isFinite(now) && Buffer.isBuffer(archive) &&
      archive.length >= 22 && archive.length <= 128 * 1024, 'SNAPSHOT_INPUT_INVALID');
    const run = reviewRun(api, sourceSha, runId);
    const receipt = reviewArchive(api, run, pin, archive, now);
    const context = requireCleanTargetContext({
      GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_ID: String(repoId),
      GITHUB_ACTOR: actor, GITHUB_ACTOR_ID: String(actorId), GITHUB_EVENT_NAME: run.event,
      GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: repo + '/' + workflow + '@refs/heads/main',
      GITHUB_RUN_ATTEMPT: String(run.run_attempt), GITHUB_SHA: run.head_sha, GITHUB_WORKFLOW_SHA: run.head_sha,
      EXPECTED_SHA: sourceSha, TARGET_CONFIRM: mode, GITHUB_RUN_ID: String(runId),
    });
    check(receipt.kind === 'PINO_GREENFIELD_CLEAN_TARGET_V1' &&
      receipt.status === 'REVIEW_PROTECTED_TARGET_SNAPSHOT_ONLY' && equal(receipt.context, context) &&
      Object.keys(authority).every(key => receipt[key] === false) && receipt.exactMigrationNameParity === true,
    'SNAPSHOT_RECEIPT_INVALID');
    const p = receipt.observation;
    check(p?.status === 'PROVIDER_SNAPSHOT_ONLY' && equal(p.reasons, []) &&
      p.accountId === context.accountId && p.expectedSourceSha === sourceSha && p.candidateDbId === candidateDbId &&
      p.candidateState === candidateState && p.postBootstrapChecksVerified === true &&
      p.quickCheck === 'ok' && p.foreignKeyViolations === 0 && p.temporaryRebuildTables === 0 &&
      equal(p.ledger, migrationNames), 'SNAPSHOT_TARGET_STATE_INVALID');
    const staging = p.stagingServing;
    const census = receipt.activeBindingCensus;
    check(staging?.sourceMatches === true && staging.sourceSha === sourceSha &&
      staging.runId === String(stagingRunId) && staging.traffic === 100 && positive(census?.workerCount) &&
      census.workerCount === p.workerSettingsCount && positive(census.activeVersionCount) &&
      census.activeVersionCount >= census.workerCount && equal(census.targetRefs, []) &&
      equal(p.workerSettingsTargetRefs, []) && digest.test(census.inventoryDigest ?? ''), 'SNAPSHOT_PERIMETER_INVALID');
    return {
      status: v2 ? 'REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY' : 'REVIEW_POST_BOOTSTRAP_SNAPSHOT_ONLY', sourceSha, runId, artifactId, archiveSha256,
      evidenceHash: receipt.evidenceHash, observedAt: receipt.observedAt, candidateDbId,
      migrationCount: migrationNames.length, ...authority,
    };
  } catch (error) {
    const reason = /^[A-Z0-9_]+$/.test(error?.message ?? '') ? error.message : 'SNAPSHOT_REVIEW_FAILED';
    return {status: 'HOLD', reason, ...authority};
  }
}
