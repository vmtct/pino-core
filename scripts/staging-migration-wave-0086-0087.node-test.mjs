import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

const workflow = readFileSync(new URL("../.github/workflows/core-staging-migrations-0086-0087.yml", import.meta.url), "utf8");

test("staging 0086-0087 workflow is exact-main, issue-gated and staging-only", () => {
  assert.match(workflow, /name: Core Staging Migrations 0086-0087/);
  assert.match(workflow, /\[GPT\] Core staging migrations 0086-0087/);
  assert.match(workflow, /CONFIRM:\[\[:space:\]\]\*APPLY_STAGING_MIGRATIONS_0086_0087/);
  assert.match(workflow, /STAGING_DB: pino-core-staging/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow, /--env staging --remote/);
  assert.match(workflow, /pino-core-staging-worker-mutation/);
  assert.match(workflow, /prod-migration-wave-0086-0087\.mjs preflight-ledger/);
  assert.match(workflow, /0086_pinoria_self_identity\.sql 0087_pinoria_unified_presence\.sql/);
  assert.match(workflow, /assert-live-issue-authority\.sh/);
  assert.doesNotMatch(workflow, /CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN/);
  assert.doesNotMatch(workflow, /--env production/);
  assert.doesNotMatch(workflow, /pino-core-prod/);
});
