// PAP-2702: persist each disposable operator effect before submission.
// This store carries no transport, credentials, or authority to send a request.
import { lstatSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { check, digest, hashCanonical, noAuthority, uuid } from './core-cd-v2-canonical.mjs';
import { prepareOperatorAbiStep, reviewOperatorAbiReadback } from './core-cd-v2-m4b-operator-abi.mjs';

const phases = ['predecessor', 'distractor', 'candidate'];
const flags = { ...noAuthority, sendable: false, effectAuthorized: false };

function inventoryPin(observation) {
  const { target, perimeter, versions, serving } = observation;
  return hashCanonical({
    target,
    perimeter,
    versions: [...versions].sort((a, b) => a.id.localeCompare(b.id)),
    serving,
  });
}

export function initializeM4cSubmissionClaims(databaseFile) {
  check(typeof databaseFile === 'string' && isAbsolute(databaseFile), 'M4C_DURABLE_DATABASE_REQUIRED');
  writeFileSync(databaseFile, '', { flag: 'wx', mode: 0o600 });
  const db = new DatabaseSync(databaseFile);
  try {
    db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE m4c_submission_claim (
        target TEXT NOT NULL,
        phase INTEGER NOT NULL CHECK (phase BETWEEN 0 AND 2),
        manifest TEXT NOT NULL,
        intent TEXT NOT NULL,
        observation TEXT NOT NULL,
        after_pin TEXT,
        readback TEXT,
        PRIMARY KEY (target, phase)
      ) STRICT;
    `);
  } finally {
    db.close();
  }
}

/**
 * The protected operator must supply its single, durable database file for the
 * disposable target and hold the actual writer lease. An unresolved claim
 * is permanent for this target and phase until independently reconciled.
 */
export function openM4cSubmissionClaims(databaseFile) {
  check(typeof databaseFile === 'string' && isAbsolute(databaseFile), 'M4C_DURABLE_DATABASE_REQUIRED');
  check(lstatSync(databaseFile).isFile(), 'M4C_DURABLE_DATABASE_REQUIRED');
  const db = new DatabaseSync(databaseFile);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;');
    check(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'm4c_submission_claim'").get(), 'M4C_DURABLE_STORE_NOT_INITIALIZED');
  } catch (error) {
    db.close();
    throw error;
  }

  const get = db.prepare('SELECT * FROM m4c_submission_claim WHERE target = ? AND phase = ?');
  // A different operation ID cannot reset the attempt budget on the same
  // Worker. The earlier phase must already have a verified readback.
  const insert = db.prepare(`
    INSERT INTO m4c_submission_claim (target, phase, manifest, intent, observation)
    SELECT ?, ?, ?, ?, ?
    WHERE ? = 0 OR EXISTS (
      SELECT 1 FROM m4c_submission_claim
      WHERE target = ? AND phase = ? AND manifest = ? AND after_pin = ?
    )
    ON CONFLICT (target, phase) DO NOTHING
  `);
  const finish = db.prepare(`
    UPDATE m4c_submission_claim SET after_pin = ?, readback = ?
    WHERE target = ? AND phase = ? AND manifest = ? AND intent = ?
      AND after_pin IS NULL
  `);

  function claim({ manifest, phase, observation, now, admissionSha256 = null }) {
    check(admissionSha256 === null || digest(admissionSha256), 'M4C_ADMISSION_EVIDENCE_INVALID');
    const plan = prepareOperatorAbiStep({ manifest, phase, observation, now });
    check(plan.status === 'OPERATOR_ABI_REVIEW_ONLY', plan.reason ?? 'M4C_INTENT_UNQUALIFIED');
    const target = manifest.target.accountId + '/' + manifest.target.workerId;
    const index = phases.indexOf(phase);
    const manifestPin = plan.intent.manifestSha256;
    const result = insert.run(
      target, index, manifestPin, plan.intentSha256,
      JSON.stringify({ schemaVersion: 2, before: observation, admissionSha256 }),
      index, target, index - 1, manifestPin, inventoryPin(observation),
    );
    check(result.changes === 1, 'M4C_CLAIM_EXISTS_OR_PRIOR_READBACK_MISSING');
    return { ...plan, admissionSha256, status: 'M4C_SUBMISSION_CLAIM_COMMITTED_REVIEW_ONLY', ...flags };
  }

  function reconcile({ manifest, phase, after, now, responseVersionId = null }) {
    check(responseVersionId === null || uuid(responseVersionId), 'M4C_RESPONSE_VERSION_INVALID');
    const index = phases.indexOf(phase);
    check(index >= 0, 'M4C_UNKNOWN_PHASE');
    const target = manifest.target.accountId + '/' + manifest.target.workerId;
    const row = get.get(target, index);
    const manifestPin = hashCanonical(manifest);
    check(row && row.manifest === manifestPin, 'M4C_EXACT_CLAIM_REQUIRED');
    const stored = JSON.parse(row.observation);
    const before = stored.schemaVersion === 2 ? stored.before : stored;
    const proof = reviewOperatorAbiReadback({
      manifest, phase, before,
      after, intentSha256: row.intent, now,
    });
    check(proof.status === 'OPERATOR_ABI_READBACK_REVIEW_ONLY', proof.reason ?? 'M4C_READBACK_UNQUALIFIED');
    check(responseVersionId === null || proof.versionId === responseVersionId, 'M4C_RESPONSE_READBACK_MISMATCH');
    const afterPin = inventoryPin(after);
    if (row.after_pin === null) {
      finish.run(afterPin, proof.readbackSha256, target, index, manifestPin, row.intent);
    }
    const recorded = get.get(target, index);
    check(recorded?.after_pin === afterPin, 'M4C_READBACK_CONFLICT');
    return {
      ...proof, admissionSha256: stored.admissionSha256 ?? null, readbackSha256: recorded.readback,
      status: 'M4C_READBACK_RECORDED_REVIEW_ONLY', ...flags,
    };
  }

  return { claim, reconcile, close: () => db.close() };
}
