import {reviewGreenfieldPostBootstrapSnapshot} from './greenfield-post-bootstrap-snapshot-review.mjs';
import {GREENFIELD_POST_REHEARSAL_V2_STATE} from './greenfield-provider-observer.mjs';
import {pinGreenfieldCandidateAcceptance} from './greenfield-release-request.mjs';
import {collectGreenfieldSourceEvidence} from './greenfield-source-preflight.mjs';

const observationWorkflow = 'core-greenfield-clean-cutover-preflight.yml';
const sourceWorkflowRef = 'vmtct/pino-core/.github/workflows/core-greenfield-source-preflight.yml@refs/heads/main';
const positive = value => Number.isSafeInteger(value) && value > 0;
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const migrationPath = /^migrations\/\d{4}_[A-Za-z0-9_]+\.sql$/;
const check = (condition, reason) => { if (!condition) throw Error(reason); };

function latestTargetRun(api, sourceSha) {
  const prefix = 'actions/workflows/' + observationWorkflow;
  const listing = api(prefix + '/runs?head_sha=' + sourceSha + '&branch=main&event=workflow_dispatch&per_page=100');
  const rows = listing?.workflow_runs;
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 100 && listing.total_count === rows.length &&
    rows.every(row => positive(row.id) && row.head_sha === sourceSha &&
      row.head_branch === 'main' && row.event === 'workflow_dispatch') &&
    new Set(rows.map(row => row.id)).size === rows.length, 'POST_BOOTSTRAP_SNAPSHOT_RUN_LIST_INVALID');
  const latest = [...rows].sort((a, b) => b.id - a.id)[0];
  check(latest.status === 'completed' && latest.conclusion === 'success' &&
    latest.run_attempt === 1, 'POST_BOOTSTRAP_SNAPSHOT_LATEST_RUN_HOLD');
  return latest.id;
}

// The protected admission reader supplies GitHub and Git data from its existing
// authenticated read transport. This proof closes no live provider gates.
export function collectCleanCutoverTargetReview({context, artifacts, api, git, fetchArchive, now}) {
  const fields = context.fields;
  const exactSource = artifacts.sourceEvidence;
  const sourceSha = fields.CORE_SHA;
  check(sha.test(sourceSha ?? '') && artifacts.sourceSha === sourceSha &&
    positive(exactSource?.runId) && positive(exactSource.attempt), 'POST_BOOTSTRAP_SOURCE_PIN_INVALID');
  const approved=pinGreenfieldCandidateAcceptance(fields).targetSnapshot;
  const runId = latestTargetRun(api, sourceSha);
  check(runId===approved.runId,'POST_REHEARSAL_APPROVED_RUN_DRIFT');
  const listing = api('actions/runs/' + runId + '/artifacts?per_page=100');
  const artifact = listing?.artifacts?.[0];
  const archiveSha256 = typeof artifact?.digest === 'string' && artifact.digest.startsWith('sha256:')
    ? artifact.digest.slice(7)
    : '';
  check(listing?.total_count === 1 && listing.artifacts.length === 1 &&
    positive(artifact?.id) && artifact.expired === false && digest.test(archiveSha256) &&
    artifact.id===approved.artifactId && archiveSha256===approved.archiveSha256,
  'POST_BOOTSTRAP_SNAPSHOT_ARTIFACT_INVALID');
  const source = collectGreenfieldSourceEvidence({
    sourceSha, api, git,
    producer: {
      kind: 'HOSTED_WORKFLOW_OBSERVATION', runId: String(exactSource.runId),
      attempt: String(exactSource.attempt), workflowRef: sourceWorkflowRef,
    },
  });
  check(source.evidenceHash === exactSource.sourceEvidenceHash, 'POST_BOOTSTRAP_SOURCE_EVIDENCE_DRIFT');
  const migrationNames = git(['ls-tree', '-r', '--name-only', sourceSha, 'migrations'])
    .toString('utf8').trim().split(/\r?\n/).filter(path => path.endsWith('.sql')).sort()
    .map(path => {
      check(migrationPath.test(path), 'POST_BOOTSTRAP_MIGRATION_TREE_DRIFT');
      return path.slice('migrations/'.length);
    });
  check(migrationNames.length === source.migrationCount, 'POST_BOOTSTRAP_MIGRATION_TREE_DRIFT');
  const pin = {
    sourceSha, runId, artifactId: artifact.id, archiveSha256, candidateDbId: fields.CANDIDATE_DB,
    stagingRunId: source.cd.runId, migrationNames, candidateState: GREENFIELD_POST_REHEARSAL_V2_STATE,
  };
  const result = reviewGreenfieldPostBootstrapSnapshot({pin, api, archive: fetchArchive(artifact.id), now});
  check(result.status === 'REVIEW_POST_REHEARSAL_V2_SNAPSHOT_ONLY', result.reason ?? 'POST_BOOTSTRAP_SNAPSHOT_HOLD');
  check(latestTargetRun(api, sourceSha) === runId, 'POST_BOOTSTRAP_SNAPSHOT_LATE_RUN_DRIFT');
  return result;
}
