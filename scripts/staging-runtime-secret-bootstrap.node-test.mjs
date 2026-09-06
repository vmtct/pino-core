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
