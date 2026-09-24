import fs from 'node:fs';

function fail(message) {
  const error = new Error(message);
  error.code = 'MIGRATION_EVIDENCE_HOLD';
  throw error;
}

const shaOk = (value) => /^[0-9a-f]{40}$/.test(String(value ?? ''));
const fingerprintOk = (value) => /^[0-9a-f]{64}$/.test(String(value ?? ''));

function validateSourceAuthority(authority) {
  if (authority?.schemaVersion !== 1 || authority?.authorityKind !== 'MIGRATION_EXECUTION' || authority?.status !== 'PASS') {
    fail('Source migration authority is not a trusted PASS receipt.');
  }
  if (!shaOk(authority?.candidateSha)) fail('Source migration authority SHA is invalid.');
  for (const key of ['workflowId', 'runId', 'runAttempt']) {
    if (!Number.isInteger(Number(authority?.[key])) || Number(authority[key]) < 1) {
      fail(`Source migration authority ${key} is invalid.`);
    }
  }
}

export function createExactEvidence({ candidate, dependencyFingerprint, authority }) {
  if (!shaOk(candidate)) fail('Candidate SHA is invalid.');
  if (!fingerprintOk(dependencyFingerprint)) fail('Migration dependency fingerprint is invalid.');
  validateSourceAuthority(authority);
  if (authority.candidateSha !== candidate) fail('Exact migration authority is not bound to the candidate SHA.');
  return {
    schemaVersion: 2,
    authorityKind: 'MIGRATION_EXECUTION',
    status: 'PASS',
    evidenceMode: 'EXACT_SHA',
    candidateSha: candidate,
    evidenceSourceSha: candidate,
    dependencyFingerprint,
    workflow: authority.workflow,
    workflowId: Number(authority.workflowId),
    runId: Number(authority.runId),
    runAttempt: Number(authority.runAttempt),
    migrateJobId: authority.migrateJobId ?? null,
  };
}

export function createCarryForwardEvidence({
  candidate,
  candidateCommit,
  candidateFingerprint,
  sourceFingerprint,
  sourceAuthority,
  currentEffectiveRuns,
}) {
  if (!shaOk(candidate)) fail('Candidate SHA is invalid.');
  validateSourceAuthority(sourceAuthority);
  const sourceSha = sourceAuthority.candidateSha;
  if (sourceSha === candidate) fail('Carry-forward source must differ from the candidate SHA.');
  if (candidateCommit?.sha !== candidate) fail('Candidate commit evidence does not match the requested SHA.');
  if (candidateCommit?.parents?.[0]?.sha !== sourceSha) fail('Carry-forward source is not the candidate first parent.');
  if ((currentEffectiveRuns?.runIds ?? []).length !== 0) {
    fail('Current candidate has an effective migration attempt; carry-forward is forbidden.');
  }
  if (!fingerprintOk(candidateFingerprint) || !fingerprintOk(sourceFingerprint)) {
    fail('Migration dependency fingerprint is invalid.');
  }
  if (candidateFingerprint !== sourceFingerprint) {
    fail('Migration dependency fingerprint changed; carry-forward is forbidden.');
  }

  return {
    schemaVersion: 2,
    authorityKind: 'MIGRATION_EXECUTION',
    status: 'PASS',
    evidenceMode: 'CARRIED_FORWARD',
    candidateSha: candidate,
    evidenceSourceSha: sourceSha,
    dependencyFingerprint: candidateFingerprint,
    workflow: sourceAuthority.workflow,
    workflowId: Number(sourceAuthority.workflowId),
    runId: Number(sourceAuthority.runId),
    runAttempt: Number(sourceAuthority.runAttempt),
    migrateJobId: sourceAuthority.migrateJobId ?? null,
  };
}

export function assertEvidenceStable(actual, expected) {
  const keys = [
    'schemaVersion', 'authorityKind', 'status', 'evidenceMode', 'candidateSha',
    'evidenceSourceSha', 'dependencyFingerprint', 'workflow', 'workflowId',
    'runId', 'runAttempt', 'migrateJobId',
  ];
  for (const key of keys) {
    if ((actual?.[key] ?? null) !== (expected?.[key] ?? null)) {
      fail(`Migration evidence changed before traffic promotion: ${key}.`);
    }
  }
  return actual;
}

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
function args(values) {
  const out = {};
  for (let i = 0; i < values.length; i += 1) {
    if (!values[i].startsWith('--')) continue;
    out[values[i].slice(2)] = values[++i];
  }
  return out;
}

if (import.meta.url === 'file://' + process.argv[1]) {
  try {
    const [command, ...rest] = process.argv.slice(2);
    const a = args(rest);
    if (command === 'exact') {
      for (const key of ['candidate', 'fingerprint', 'authority-file']) if (!a[key]) fail('Missing --' + key + '.');
      console.log(JSON.stringify(createExactEvidence({
        candidate: a.candidate,
        dependencyFingerprint: a.fingerprint,
        authority: read(a['authority-file']),
      })));
    } else if (command === 'carry') {
      for (const key of ['candidate', 'candidate-commit-file', 'candidate-fingerprint', 'source-fingerprint', 'source-authority-file', 'current-effective-runs-file']) {
        if (!a[key]) fail('Missing --' + key + '.');
      }
      console.log(JSON.stringify(createCarryForwardEvidence({
        candidate: a.candidate,
        candidateCommit: read(a['candidate-commit-file']),
        candidateFingerprint: a['candidate-fingerprint'],
        sourceFingerprint: a['source-fingerprint'],
        sourceAuthority: read(a['source-authority-file']),
        currentEffectiveRuns: read(a['current-effective-runs-file']),
      })));
    } else if (command === 'compare') {
      for (const key of ['actual-file', 'expected-file']) if (!a[key]) fail('Missing --' + key + '.');
      console.log(JSON.stringify(assertEvidenceStable(read(a['actual-file']), read(a['expected-file']))));
    } else {
      fail('Unknown command.');
    }
  } catch (error) {
    console.error('MIGRATION_EVIDENCE: HOLD ' + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
  }
}
