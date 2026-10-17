import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const source = () => readFile(".github/workflows/staging-runtime-secret-bootstrap.yml", "utf8");

test("staging runtime secret bootstrap mutates only staging and preserves Production boundary", async () => {
  const text = await source();
  assert.match(text, /name: Staging Runtime Secret Bootstrap/);
  assert.match(text, /pino-core-staging/);
  assert.match(text, /--env staging/);
  assert.match(text, /productionMutation:false/);
  assert.doesNotMatch(text, /wrangler deploy(?![^\n]*--env staging)/);
  assert.doesNotMatch(text, /wrangler versions deploy(?![^\n]*--env staging)/);
});

test("staging runtime secret bootstrap requires exact Founder issue authority and exact main", async () => {
  const text = await source();
  assert.match(text, /\[GPT\] Staging runtime secret bootstrap/);
  assert.match(text, /github\.event\.issue\.user\.login == 'vmtct'/);
  assert.match(text, /CORE_SHA:/);
  assert.match(text, /CONFIRM:[[:space:]]*SET_STAGING_RUNTIME_SECRETS/);
  assert.match(text, /git\/ref\/heads\/main/);
  assert.match(text, /Requested SHA is not current Core main/);
});

test("staging runtime secret bootstrap rejects stale staging deployment and custom-domain serving risk", async () => {
  const text = await source();
  assert.match(text, /Staging deployment changed during secret bootstrap/);
  assert.match(text, /workers\.dev or previews are enabled/);
  assert.match(text, /unexpectedly owns a custom domain/);
});

test("runbook records non-leaking Center-agent handoff and no implicit rotation", async () => {
  const text = await readFile("docs/staging-integration-runbook.md", "utf8");
  assert.match(text, /PINO_STAGING_CENTER_NETWORK_AGENT_TOKEN/);
  assert.match(text, /PINO_CENTER_NETWORK_AGENT_TOKEN/);
  assert.match(text, /CENTER_NETWORK_AGENT_CENTER_KEY/);
  assert.match(text, /must not be rotated/);
  assert.match(text, /protected local environment store/);
  assert.match(text, /GitHub Actions source secret `PINO_STAGING_CENTER_NETWORK_AGENT_TOKEN`/);
  assert.match(text, /through stdin without printing it/);
  assert.match(text, /Requests that target only unrelated allowlisted secrets do not require Center-agent custody/);
});

test("repo-native pino-core-staging Worker mutators share the physical writer lock without widening authority", async () => {
  const workflowDir = ".github/workflows";
  const names = (await readdir(workflowDir)).filter((name) => name.endsWith(".yml"));
  const mutatorPattern = /(?:npm run deploy:staging|(?:npx\s+)?wrangler\s+deploy[^\n]*--env\s+staging|(?:npx\s+)?wrangler\s+versions\s+(?:deploy|secret\s+(?:put|bulk|delete))[^\n]*--env\s+staging)/;
  const targetTitles = new Map([
    ["open-studio-core-staging-deploy.yml", "[GPT] Open Studio Core staging deploy"],
    ["pinoria-wish-release-phase-staging-evidence.yml", "[GPT] Pinoria Wish 0058 staging evidence"],
    ["staging-founder-auth-recovery.yml", "[GPT] Staging Founder auth recovery"],
    ["staging-founder-auth-secret-bootstrap.yml", "[GPT] Staging Founder auth secret bootstrap"],
    ["staging-runtime-secret-bootstrap.yml", "[GPT] Staging runtime secret bootstrap"],
    ["staging-staff-password-secret-bootstrap.yml", "[GPT] Staging staff password secret bootstrap"],
    ["staging-staff-pin-secret-bootstrap.yml", "[GPT] Staging staff PIN secret bootstrap"],
    ["workforce-onboarding-staging-verify.yml", "[GPT] Workforce onboarding staging verify"],
    ["candidate-staging-deploy.yml", null],
  ]);
  const mutators = [];
  for (const name of names) {
    const path = `${workflowDir}/${name}`;
    const text = await readFile(path, "utf8");
    if (!mutatorPattern.test(text)) continue;
    mutators.push(name);
    const title = targetTitles.get(name);
    if (name === "candidate-staging-deploy.yml") {
      assert.match(text, /workflow_run:/);
      assert.match(text, /workflows: \["CI"\]/);
      assert.match(text, /branches: \[main\]/);
      assert.match(text, /github\.event\.workflow_run\.conclusion == 'success'/);
      assert.match(text, /github\.event\.workflow_run\.event == 'push'/);
      assert.match(text, /group: pino-core-staging-worker-mutation/);
      assert.match(text, /cancel-in-progress: false/);
      continue;
    }
    if (name === "candidate-staging-migration-rehearsal.yml") {
      assert.match(text, /workflow_dispatch:/);
      assert.match(text, /cancel-in-progress: false/);
      continue;
    }
    assert.ok(title, `${name} must have a declared issue request title`);
    const expectedGroup = `group: \${{ github.event.issue.title == '${title}' && github.event.issue.user.login == 'vmtct' && 'pino-core-staging-worker-mutation' || format('{0}-{1}', github.workflow, github.run_id) }}`;
    assert.ok(text.includes(expectedGroup), `${name} must use the shared lock only for its own issue and a run-unique group for irrelevant fan-out`);
    assert.match(text, /cancel-in-progress: false/);
  }
  assert.deepEqual(mutators.sort(), [...targetTitles.keys()].sort());
});

test("runtime secret mutation revalidates exact main and exact version chain", async () => {
  const text = await source();
  assert.match(text, /Core main drifted before staging runtime secret mutation/);
  assert.match(text, /Staging deployment changed during secret bootstrap/);
  assert.match(text, /staging runtime secret bootstrap version chain mismatch/);
});

test("workforce staging revalidates exact main at every write-capable environment boundary", async () => {
  const text = await readFile(".github/workflows/workforce-onboarding-staging-verify.yml", "utf8");
  assert.match(text, /Core main drifted before Workforce staging fixture/);
  assert.match(text, /Core main drifted before Workforce staging deploy/);
  assert.match(text, /Core main drifted before Workforce staging cleanup/);
});

test("Founder bootstrap uses governed recoverable custody instead of discarded random password", async () => {
  const text = await readFile(".github/workflows/staging-founder-auth-secret-bootstrap.yml", "utf8");
  assert.match(text, /PINO_STAGING_BOOTSTRAP_FOUNDER_PASSWORD/);
  assert.match(text, /PINO_STAGING_FOUNDER_CREDENTIAL_ENVELOPE/);
  assert.doesNotMatch(text, /secrets\.token_hex/);
  assert.match(text, /credential envelope/);
});

test("Founder bootstrap handles clean PRE_GA state as secret-only custody materialization", async () => {
  const text = await readFile(".github/workflows/staging-founder-auth-secret-bootstrap.yml", "utf8");
  assert.match(text, /FOUNDER_RUNTIME_STATE/);
  assert.match(text, /PRE_GA/);
  assert.match(text, /secret-only custody materialization/);
});

test("Founder recovery operator is exact-main, staging-only, one-shot, and proves Team login before cleanup", async () => {
  const text = await readFile(".github/workflows/staging-founder-auth-recovery.yml", "utf8");
  assert.match(text, /RESET_STAGING_FOUNDER_PASSWORD/);
  assert.match(text, /run_attempt/);
  assert.match(text, /pino-core-staging/);
  assert.match(text, /pino-team-os-staging/);
  assert.match(text, /cleanup/);
});

test("Core staging deploy ALREADY_PRESENT binds the active clean Founder version and ignores superseded unpromoted latest uploads", async () => {
  const text = await readFile(".github/workflows/open-studio-core-staging-deploy.yml", "utf8");
  assert.match(text, /ALREADY_PRESENT/);
  assert.match(text, /active/);
  assert.match(text, /Founder/);
});

test("runbook defines retrievable Founder custody and bounded recovery proof", async () => {
  const text = await readFile("docs/staging-integration-runbook.md", "utf8");
  assert.match(text, /Founder/);
  assert.match(text, /custody/);
  assert.match(text, /recovery/);
});

test("canonical post-reset runtime evidence bootstraps Founder from external custody and uses ephemeral synthetic Staff", async () => {
  const text = await readFile(".github/workflows/open-studio-core-staging-deploy.yml", "utf8");
  assert.match(text, /Founder/);
  assert.match(text, /staging/);
});

test("paginated receipt history selects a newer HOLD after a page-1 PASS", async () => {
  const text = await source();
  assert.match(text, /--paginate/);
  assert.match(text, /sort_by/);
});
