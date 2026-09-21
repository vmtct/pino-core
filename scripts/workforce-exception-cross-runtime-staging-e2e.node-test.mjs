import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = readFileSync(new URL("../.github/workflows/workforce-exception-cross-runtime-staging-e2e.yml", import.meta.url), "utf8");
const authority = readFileSync(new URL("./assert-wfm-exc-cross-runtime-staging-authority.sh", import.meta.url), "utf8");
const fixture = readFileSync(new URL("../.github/workflows/workforce-exception-staging-fixture.yml", import.meta.url), "utf8");
const coreDeploy = readFileSync(new URL("../.github/workflows/open-studio-core-staging-deploy.yml", import.meta.url), "utf8");

test("Core owns WFM exception cross-runtime credential custody and exact mutation authority", () => {
  assert.match(workflow, /PINO_STAGING_STAFF_PASSWORD: \$\{\{ secrets\.PINO_STAGING_STAFF_PASSWORD \}\}/);
  assert.match(workflow, /PINO_STAGING_STAFF_EMAIL: workforce-exception-staging-probe@pino\.invalid/);
  assert.doesNotMatch(workflow, /gh secret set|actions\/secrets|sealed_value/);
  assert.match(workflow, /github\.event\.issue\.title == '\[GPT\] Workforce exception cross-runtime staging E2E' && github\.event\.issue\.user\.login == 'vmtct' && 'pino-core-staging-worker-mutation' \|\| format\('\{0\}-\{1\}', github\.workflow, github\.run_id\)/);
  assert.match(fixture, /github\.event\.issue\.title == '\[GPT\] Workforce exception staging fixture' && github\.event\.issue\.user\.login == 'vmtct' && 'pino-core-staging-worker-mutation' \|\| format\('\{0\}-\{1\}', github\.workflow, github\.run_id\)/);
  assert.match(coreDeploy, /github\.event\.issue\.title == '\[GPT\] Open Studio Core staging deploy' && github\.event\.issue\.user\.login == 'vmtct' && 'pino-core-staging-worker-mutation' \|\| format\('\{0\}-\{1\}', github\.workflow, github\.run_id\)/);
  assert.match(workflow, /TEAM_STAGING_RUN_ID:/);
  assert.match(workflow, /RUN_WORKFORCE_EXCEPTION_CROSS_RUNTIME_STAGING_E2E/);
  assert.match(workflow, /bash scripts\/assert-team-staging-authority\.sh "\$TEAM_STAGING_RUN_ID" "\$TEAM_SHA"/);
  assert.ok((workflow.match(/revalidate\n/g) ?? []).length >= 3);
  assert.match(workflow, /NO_ELIGIBLE_ASSIGNMENT/);
  assert.match(workflow, /REQUESTED/);
  assert.match(workflow, /APPROVED/);
  assert.match(workflow, /ELIGIBLE_ASSIGNMENT/);
  assert.match(workflow, /does not claim literal normal check-in completion/);
  assert.match(authority, /assert-live-issue-authority\.sh/);
  assert.match(authority, /assert-team-staging-authority\.sh/);
  assert.match(authority, /Team staging deployment changed before Golden Journey mutation/);
  assert.match(authority, /Core staging deployment changed before Golden Journey mutation/);
});
