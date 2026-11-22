// PAP-2273 · Core migration verification and M3 handoff: keep canonical actor tables in the shared setup.
// Legacy demographic fixture views are installed only by test files that explicitly need them.
import { applyD1Migrations, env } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";

const testEnv = env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] };
await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
