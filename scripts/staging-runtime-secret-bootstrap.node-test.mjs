import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const workflowPath = ".github/workflows/staging-runtime-secret-bootstrap.yml";

async function source() {
  return readFile(workflowPath, "utf8");
}

test("staging runtime secret bootstrap is exact-main and explicit-confirm gated", async () => {
  const text = await source();
  assert.match(text, /CORE_SHA/);
  assert.match(text, /SET_STAGING_RUNTIME_SECRETS/);
  assert.match(text, /git\/ref\/heads\/main/);
  assert.match(text, /actions\/workflows\/ci\.yml\/runs/);
  assert.match(text, /merge_commit_sha/);
});

test("staging runtime secret bootstrap is create-if-absent for all three bindings", async () => {
  const text = await source();
  for (const name of ["STAFF_REGISTRATION_PII_KEY", "PRACTICE_PUBLICATION_HMAC_KEY_V1", "CENTER_NETWORK_AGENT_TOKEN"]) {
    assert.match(text, new RegExp(name));
    assert.match(text, new RegExp(`versions secret put ${name} --env staging`));
  }
  assert.match(text, /openssl rand -hex 32/);
  assert.doesNotMatch(text, /versions secret put .*--env production/);
});


test("create-if-absent state is read from the latest uploaded version for retry safety", async () => {
  const text = await source();
  assert.match(text, /versions list --env staging --json/);
  assert.match(text, /versions view "\$latest_version" --env staging --json/);
  assert.match(text, /\.resources\.bindings/);
  assert.match(text, /latest_version_before/);
  assert.match(text, /latest_version_after/);
  assert.doesNotMatch(text, /workers\/scripts\/\$\{CORE_STAGING_WORKER\}\/settings/);
});

test("Center token comes from the governed consumer source secret", async () => {
  const text = await source();
  assert.match(text, /secrets\.PINO_STAGING_CENTER_NETWORK_AGENT_TOKEN/);
  assert.match(text, /CENTER_AGENT_SOURCE/);
  assert.match(text, /Center agent source secret unavailable/);
  assert.doesNotMatch(text, /openssl rand[^\n]*CENTER_NETWORK_AGENT_TOKEN/);
});

test("bootstrap proves staging deployment and ingress perimeter remain unchanged", async () => {
  const text = await source();
  assert.match(text, /before_version/);
  assert.match(text, /after_version/);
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
});

test("Founder bootstrap uses governed recoverable custody instead of discarded random password", async () => {
  const text = await readFile(".github/workflows/staging-founder-auth-secret-bootstrap.yml", "utf8");
  assert.match(text, /secrets\.STAGING_FOUNDER_RECOVERY_PASSWORD/);
  assert.match(text, /STAGING_FOUNDER_RECOVERY_PASSWORD custody secret unavailable or invalid/);
  assert.doesNotMatch(text, /Pino-Staging-\$\(openssl rand/);
  assert.doesNotMatch(text, /versions secret .*--env production/);
});

test("Founder recovery operator is exact-main, staging-only, one-shot, and proves Team login before cleanup", async () => {
  const text = await readFile(".github/workflows/staging-founder-auth-recovery.yml", "utf8");
  assert.match(text, /RESET_STAGING_FOUNDER_PASSWORD/);
  assert.match(text, /RECOVERY_REF/);
  assert.match(text, /git\/ref\/heads\/main/);
  assert.match(text, /actions\/workflows\/ci\.yml\/runs/);
  assert.match(text, /PINO_FOUNDER_RECOVERY_PASSWORD/);
  assert.match(text, /PINO_FOUNDER_RECOVERY_REF/);
  assert.match(text, /TEAM_STAGING_URL.*pino-team-os-staging/);
  assert.match(text, /ACCESS_FOUNDER_PASSWORD_RECOVERED/);
  assert.match(text, /versions secret delete PINO_FOUNDER_RECOVERY_PASSWORD/);
  assert.match(text, /versions secret delete PINO_FOUNDER_RECOVERY_REF/);
  assert.match(text, /versions view .*clean_version.*--env staging --json/);
  assert.match(text, /Recovery bindings still present after cleanup/);
  assert.match(text, /old_version/);
  assert.match(text, /versions upload --env staging.*Founder recovery base/);
  assert.match(text, /Upload and promote exact reviewed recovery base/);
  assert.match(text, /Exact reviewed recovery base lost required binding/);
  assert.match(text, /Core main drifted before recovery base promotion/);
  assert.match(text, /Core main drifted before recovery materialization/);
  assert.equal((text.match(/git\/ref\/heads\/main/g) ?? []).length >= 3, true);
  assert.match(text, /Founder bootstrap probe returned unexpected HTTP/);
  assert.match(text, /JOIN access_staff_password_credentials/);
  assert.match(text, /steps\.recovery_base\.outputs\.serving_changed/);
  assert.match(text, /bootstrap_proven=true/);
  assert.match(text, /Canonical Founder bootstrap completed/);
  assert.match(text, /staging D1 bootstrap\/password state remains/);
  assert.ok(text.indexOf("Upload and promote exact reviewed recovery base") < text.indexOf("Bootstrap and resolve canonical staging Founder identity"));
  assert.ok(text.indexOf("Bootstrap and resolve canonical staging Founder identity") < text.indexOf("Materialize one-shot recovery binding and promote it"));
  assert.match(text, /Staging latest version drifted after exact reviewed recovery-base upload/);
  assert.match(text, /Staging latest version drifted before recovery cleanup/);
  assert.match(text, /Staging latest version drifted during recovery cleanup/);
  assert.match(text, /versions deploy.*--env staging/);
  assert.doesNotMatch(text, /--env production/);
});

test("runbook defines retrievable Founder custody and bounded recovery proof", async () => {
  const text = await readFile("docs/staging-integration-runbook.md", "utf8");
  assert.match(text, /authorized external custody/);
  assert.match(text, /staging-founder-auth-recovery\.yml/);
  assert.match(text, /exactly one `ACCESS_FOUNDER_PASSWORD_RECOVERED` audit event/);
  assert.match(text, /clean PRE_GA reset/);
  assert.match(text, /intentionally-invalid Team staging login/);
  assert.match(text, /canonical runtime bootstrap path/);
  assert.match(text, /removes the recovery bindings from the active serving version/);
  assert.match(text, /never the password/);
});
