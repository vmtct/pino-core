// PAP-1017: candidate-only native binding probe and internal Center session.
// No CLI, network transport, credential acquisition or release authority.
// Only the separately admitted protected caller may establish the actual
// binding identity, isolation, Founder authority and exclusive release window.
import {
  executeCleanCutoverCenterBatch,
  recoverCleanCutoverCenterBatch,
  type CleanCutoverCenterPlan,
  type CleanCutoverCenterObservation,
} from "./greenfield-initial-center-bootstrap-plan";

// Independent exact pins: never derive the allowlist from the supplied file.
const expectedConfig = {
  name: "pino-core-pap1017-candidate-bootstrap",
  account_id: "952c3c8a236f8e4cbcf6ee10b86ad70c",
  compatibility_date: "2026-08-13",
  workers_dev: false,
  preview_urls: false,
  d1_databases: [{
    binding: "DB",
    database_name: "pino-core-cutover-20261127-pap1017",
    database_id: "b7c0f18c-afc2-4f2c-beed-949838d9bbfd",
    remote: true,
  }],
};
const canonicalConfig = JSON.stringify(expectedConfig);
type CandidateConfig = typeof expectedConfig;
type Runtime = { env: { DB: D1Database }; dispose: () => Promise<void> };
type Opener = (config: CandidateConfig) => Promise<Runtime>;

function requireEvidence(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}

export function verifyCleanCandidateConfig(config: unknown): CandidateConfig {
  requireEvidence(JSON.stringify(config) === canonicalConfig, "CANDIDATE_CONFIG_DRIFT");
  return JSON.parse(canonicalConfig) as CandidateConfig;
}

function verifyMigrationNames(exactMigrations: readonly string[]) {
  requireEvidence(exactMigrations.length > 0 &&
    exactMigrations.every(n => /^\d{4}_[A-Za-z0-9_]+\.sql$/.test(n)) &&
    new Set(exactMigrations).size === exactMigrations.length, "CANDIDATE_MIGRATION_INPUT");
}

async function readOnly(db: D1Database, sql: string) {
  const result = await db.prepare(sql).all<Record<string, unknown>>();
  requireEvidence(result.success && result.meta.changes === 0 &&
    result.meta.changed_db === false && result.meta.rows_written === 0,
    "CANDIDATE_PROBE_READBACK");
  return result;
}

// Bounded native reads, not a transaction or proof of continuous isolation.
// Full quick_check remains mandatory in the protected provider snapshot.
export async function verifyCleanCandidateSchema(db: D1Database, exactMigrations: readonly string[]) {
  verifyMigrationNames(exactMigrations);
  const ledger = await readOnly(db, "SELECT name FROM d1_migrations ORDER BY id");
  const foreignKeys = await readOnly(db, "PRAGMA foreign_key_check");
  requireEvidence(JSON.stringify(ledger.results.map(r => r.name)) === JSON.stringify(exactMigrations),
    "CANDIDATE_MIGRATION_DRIFT");
  requireEvidence(foreignKeys.results.length === 0, "CANDIDATE_STATE_DRIFT");
  return ledger.results.length;
}

function requireSingleBinding(runtime: Runtime) {
  requireEvidence(Object.keys(runtime.env).length === 1 && runtime.env.DB,
    "CANDIDATE_RUNTIME_BINDINGS_DRIFT");
  return runtime.env.DB;
}

export async function readCleanCandidateBinding(db: D1Database, exactMigrations: readonly string[]) {
  const migrationCount = await verifyCleanCandidateSchema(db, exactMigrations);
  const centers = await readOnly(db, "SELECT count(*) n FROM centers");
  requireEvidence(centers.results.length === 1 && centers.results[0]?.n === 0,
    "CANDIDATE_STATE_DRIFT");
  return {
    status: "CANDIDATE_BINDING_READBACK_ONLY" as const,
    migrationCount,
    centerCount: 0,
    releaseAuthorized: false,
    writeAuthorized: false,
    providerIdentityVerified: false,
    runtimeIsolationVerified: false,
    fullIntegrityVerified: false,
  };
}

// The factory is intentionally injected, not a publicly callable live
// transport. A real protected caller must first independently admit it.
export async function probeCleanCandidateRuntime(
  config: unknown,
  exactMigrations: readonly string[],
  open: Opener,
) {
  const runtime = await open(verifyCleanCandidateConfig(config));
  try {
    return await readCleanCandidateBinding(requireSingleBinding(runtime), exactMigrations);
  } finally {
    await runtime.dispose();
  }
}

// Internal composition only: the same exact candidate binding is used for
// schema checks, the canonical atomic batch, and its durable readback. The
// opener and live observations must be independently admitted by a trusted
// caller. Neither a supplied plan nor this result authorizes live execution.
// Do not impose a blank-Center probe on exact receipt recovery/replay.
async function runCleanCandidateCenterSession(
  operation: "bootstrap" | "recover",
  config: unknown,
  exactMigrations: readonly string[],
  plan: CleanCutoverCenterPlan,
  open: Opener,
  readObservation: () => Promise<CleanCutoverCenterObservation>,
  clock: () => Date = () => new Date(),
) {
  const pinned = verifyCleanCandidateConfig(config);
  const names = Object.freeze([...exactMigrations]);
  verifyMigrationNames(names);
  const p = Object.freeze({ ...plan });
  requireEvidence(p.mode === "GREENFIELD_CLEAN_CUTOVER" &&
    p.candidateDb === pinned.d1_databases[0]?.database_id,
    "CANDIDATE_SESSION_TARGET_DRIFT");

  const noAuthority = {
    releaseAuthorized: false,
    writeAuthorized: false,
    providerIdentityVerified: false,
    runtimeIsolationVerified: false,
    fullIntegrityVerified: false,
    reopenAuthorized: false,
  } as const;
  // If open fails, a partial remote connection cannot be assumed closed.
  let runtime: Runtime;
  try {
    runtime = await open(pinned);
  } catch {
    return {
      status: "HOLD_CANDIDATE_RUNTIME_OPEN" as const,
      batch: null, sessionClosed: false, batchAttempted: false,
      outcomeUncertain: operation === "recover", ...noAuthority,
    };
  }
  let batch: Awaited<ReturnType<typeof executeCleanCutoverCenterBatch>> | null = null;
  let enteredExecutor = false;
  let sessionClosed = false;
  try {
    const db = requireSingleBinding(runtime);
    await verifyCleanCandidateSchema(db, names);
    enteredExecutor = true;
    const runBatch = operation === "recover" ? recoverCleanCutoverCenterBatch : executeCleanCutoverCenterBatch;
    batch = await runBatch(db, p, readObservation, clock);
  } catch {
    // Never automatically open another session or retry an uncertain batch.
  } finally {
    try {
      await runtime.dispose();
      sessionClosed = true;
    } catch {
      // Even an observed commit must HOLD while session disposal is unknown.
    }
  }
  const status = !sessionClosed ? "HOLD_CANDIDATE_RUNTIME_DISPOSAL" as const :
    batch ? batch.status :
      enteredExecutor ? "HOLD_BATCH_OUTCOME_REQUIRES_READBACK" as const : "HOLD_BEFORE_BATCH" as const;
  return {
    status, batch, sessionClosed,
    batchAttempted: operation === "recover" ? false : batch ? batch.batchAttempted : enteredExecutor ? null : false,
    outcomeUncertain: batch ? batch.outcomeUncertain : operation === "recover" || enteredExecutor,
    ...noAuthority,
  };
}

export const executeCleanCandidateCenterSession = runCleanCandidateCenterSession.bind(null, "bootstrap");
export const recoverCleanCandidateCenterSession = runCleanCandidateCenterSession.bind(null, "recover");
