import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import config from "../ops/wrangler.greenfield-clean-candidate.json";
import { probeCleanCandidateRuntime, verifyCleanCandidateConfig } from "../ops/greenfield-clean-candidate-runtime";

const migrations = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS.map(m => m.name);
it("pins only the candidate D1 and rejects unrelated runtime configuration before open", async () => {
  expect(verifyCleanCandidateConfig(config)).toEqual(config);
  let opened = 0;
  const open = () => { opened++; return Promise.reject(Error("unexpected open")); };
  for (const bad of [
    { ...config, workers_dev: true },
    { ...config, account_id: "00000000000000000000000000000000" },
    { ...config, name: "unrelated-worker" },
    { ...config, routes: [{ pattern: "example.invalid/*" }] },
    { ...config, preview_urls: true },
    { ...config, services: [{ binding: "OTHER" }] },
    { ...config, r2_buckets: [{ binding: "MEDIA" }] },
    { ...config, d1_databases: [{ ...config.d1_databases[0], database_id: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71" }] },
  ]) {
    await expect(probeCleanCandidateRuntime(bad, migrations, open)).rejects.toThrow("CANDIDATE_CONFIG_DRIFT");
  }
  expect(opened).toBe(0);
});

it("reads exact migrated fresh local D1, disposes on success and failure, grants no authority", async () => {
  let disposed = 0;
  const open = () => Promise.resolve({
    env: { DB: env.DB },
    dispose: () => { disposed++; return Promise.resolve(); },
  });
  const result = await probeCleanCandidateRuntime(config, migrations, open);
  expect(result).toEqual({
    status: "CANDIDATE_BINDING_READBACK_ONLY", migrationCount: migrations.length, centerCount: 0,
    releaseAuthorized: false, writeAuthorized: false,
    providerIdentityVerified: false, runtimeIsolationVerified: false, fullIntegrityVerified: false,
  });
  expect(disposed).toBe(1);
  await expect(probeCleanCandidateRuntime(config, migrations.slice(1), open)).rejects.toThrow("CANDIDATE_MIGRATION_DRIFT");
  expect(disposed).toBe(2);
  const extra = () => Promise.resolve({
    env: { DB: env.DB, OTHER: env.DB },
    dispose: () => { disposed++; return Promise.resolve(); },
  });
  await expect(probeCleanCandidateRuntime(config, migrations, extra)).rejects.toThrow("CANDIDATE_RUNTIME_BINDINGS_DRIFT");
  expect(disposed).toBe(3);
  expect(await env.DB.prepare("SELECT count(*) n FROM centers").first("n")).toBe(0);
});
