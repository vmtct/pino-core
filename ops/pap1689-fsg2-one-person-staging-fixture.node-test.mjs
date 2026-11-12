// PAP-1689 / Epic PAP-1097: offline safety tests. No Staging access.
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("./pap1689-fsg2-one-person-staging-fixture.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/pap1689-fsg2-one-person-staging-fixture.yml", import.meta.url), "utf8");
test("Founder exact-one Staging admission, not a Production writer", () => {
  assert.match(source, /PINO_TARGET_ENV === "staging"/);
  assert.match(source, /PAP1689_FIXTURE_ADMISSION === ADMISSION/);
  assert.match(source, /GITHUB_ACTOR === "vmtct"/);
  assert.match(source, /0171_pinoria_self_nickname\.sql/);
  assert.match(source, /EXACT_QA_STUDENT_ALREADY_EXISTS_NO_RETRY/);
  assert.match(source, /QA_PARENT_EMAIL_ALREADY_EXISTS_NO_RETRY/);
  assert.doesNotMatch(source, /wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION/);
});
test("one canonical Student Intake + Center Affiliation + Person via business services", () => {
  assert.match(source, /new StudentIntakeService\(db\)\.create\(context/);
  assert.match(source, /new StagingCenterAffiliationFixtureService\(db\)\.create\(context/);
  assert.match(source, /new PersonIdentityService\(db\)\.ensureForStudent\(context, studentId\)/);
  assert.match(source, /SELF_MUST_BE_ABSENT/);
  assert.match(source, /UNAUTHORIZED_COUNT_DELTA_/);
  assert.doesNotMatch(source, /db\.prepare\(\s*["']INSERT INTO/);
  assert.doesNotMatch(source, /db\.prepare\(\s*["']UPDATE /);
  assert.doesNotMatch(source, /PinoriaSelfService|ensureForPerson|pinoriaSelfs\.create/);
});
test("workflow founder-only, current main SHA+CI, serial staging writer", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /(^|\n)\s+(?:push|pull_request|schedule|workflow_run):/);
  assert.match(workflow, /test "\$GITHUB_ACTOR" = "vmtct"/);
  assert.match(workflow, /test "\$GITHUB_REF" = "refs\/heads\/main"/);
  assert.match(workflow, /pino-core-staging-worker-mutation/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow, /PAP1689_FSG2_CREATE_ONE_QA_STUDENT_PERSON_NO_SELF_STAGING_ONLY/);
  assert.match(workflow, /ref: \$\{\{ inputs\.core_sha \}\}/);
  assert.match(workflow, /status=="completed" and \.conclusion=="success"/);
  assert.doesNotMatch(workflow, /wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION/);
});
