// PAP-1017: candidate-only native binding probe. No CLI, network transport,
// credential acquisition, release authority or production mutation.
// A separately admitted protected caller must prove the actual proxy perimeter,
// binding identity, exclusive window and session disposal before any write.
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

function requireEvidence(value: unknown, reason: string): asserts value {
  if (!value) throw Error(reason);
}

export function verifyCleanCandidateConfig(config: unknown): CandidateConfig {
  requireEvidence(JSON.stringify(config) === canonicalConfig, "CANDIDATE_CONFIG_DRIFT");
  return JSON.parse(canonicalConfig) as CandidateConfig;
}

export async function readCleanCandidateBinding(db: D1Database, exactMigrations: readonly string[]) {
  requireEvidence(exactMigrations.length > 0 &&
    exactMigrations.every(n => /^\d{4}_[A-Za-z0-9_]+\.sql$/.test(n)) &&
    new Set(exactMigrations).size === exactMigrations.length, "CANDIDATE_MIGRATION_INPUT");
  // Independent bounded native reads, not a transaction or proof of continuous
  // isolation. Full quick_check remains mandatory in the protected provider
  // snapshot; this probe does not claim full DB integrity.
  const read = async (sql: string) => {
    const result = await db.prepare(sql).all<Record<string, unknown>>();
    requireEvidence(result.success && result.meta.changes === 0 &&
      result.meta.changed_db === false && result.meta.rows_written === 0,
      "CANDIDATE_PROBE_READBACK");
    return result;
  };
  const ledger = await read("SELECT name FROM d1_migrations ORDER BY id");
  const foreignKeys = await read("PRAGMA foreign_key_check");
  const centers = await read("SELECT count(*) n FROM centers");
  requireEvidence(JSON.stringify(ledger.results.map(r => r.name)) === JSON.stringify(exactMigrations),
    "CANDIDATE_MIGRATION_DRIFT");
  requireEvidence(foreignKeys.results.length === 0 && centers.results.length === 1 &&
    centers.results[0]?.n === 0,
    "CANDIDATE_STATE_DRIFT");
  return {
    status: "CANDIDATE_BINDING_READBACK_ONLY" as const,
    migrationCount: ledger.results.length,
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
  open: (config: CandidateConfig) => Promise<Runtime>,
) {
  const runtime = await open(verifyCleanCandidateConfig(config));
  try {
    requireEvidence(Object.keys(runtime.env).length === 1 && runtime.env.DB,
      "CANDIDATE_RUNTIME_BINDINGS_DRIFT");
    return await readCleanCandidateBinding(runtime.env.DB, exactMigrations);
  } finally {
    await runtime.dispose();
  }
}
