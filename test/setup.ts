import { applyD1Migrations, env } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { installPersonActorFixtureViews } from "./helpers/person-actor-fixture-views";

const testEnv = env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] };
await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
await installPersonActorFixtureViews(testEnv.DB);
