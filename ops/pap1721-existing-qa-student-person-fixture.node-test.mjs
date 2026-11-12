// PAP-1721 / Epic PAP-1705 PNR-AVATAR-CRUD. Offline fixture safety tests only.
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("./pap1721-existing-qa-student-person-fixture.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/pap1721-existing-qa-student-person-fixture.yml", import.meta.url), "utf8");

test("PAP-1721 immutable QA Student and Staging-only admission", () => {
 assert.match(source, /PINO_TARGET_ENV === "staging"/);
 assert.match(source, /PAP1721_FIXTURE_ADMISSION === ADMISSION/);
 assert.match(source, /GITHUB_ACTOR === "vmtct"/);
 assert.match(source, /01a1a61c-ab78-7ade-8a26-37c0aaef0332/);
 assert.match(source, /01a0b29a-3acd-7a18-a0f2-cf6016548ab5/);
 assert.match(source, /EXACT_QA_STUDENT_PRECONDITION/);
 assert.match(source, /EXACT_QA_CENTER_AFFILIATION_REQUIRED/);
 assert.match(source, /QA_GUARDIAN_AND_INVALID_CONTACT_REQUIRED/);
 assert.match(source, /EXACT_STUDENT_ALREADY_HAS_PERSON_NO_RETRY/);
 assert.match(source, /PERSON_MUST_HAVE_NO_AVATAR/);
 assert.doesNotMatch(source, /--env production|CLOUDFLARE_D1_PRODUCTION/);
});
test("PAP-1721 canonical Person business writer, no ad-hoc D1 writes or Avatar", () => {
 assert.match(source, /new PersonIdentityService\(db\)\.ensureForStudent\(context, studentId\)/);
 assert.match(source, /PERSON_DELTA_NOT_ONE/);
 assert.match(source, /CANONICAL_PERSON_AUDIT_PAIR_REQUIRED/);
 assert.match(source, /UNAUTHORIZED_DELTA_/);
 assert.doesNotMatch(source, /db\.prepare\(\s*["'`]INSERT INTO/);
 assert.doesNotMatch(source, /db\.prepare\(\s*["'`]UPDATE /);
 assert.doesNotMatch(source, /new StudentIntakeService|new StagingCenterAffiliationFixtureService|PinoriaSelfService/);
});
test("PAP-1721 workflow exact Founder actor/SHA/CI/serial Staging writer", () => {
 assert.match(workflow, /workflow_dispatch:/);
 assert.doesNotMatch(workflow, /(^|\n)\s+(?:push|pull_request|schedule|workflow_run):/);
 assert.match(workflow, /test "\$GITHUB_ACTOR" = "vmtct"/);
 assert.match(workflow, /test "\$GITHUB_REF" = "refs\/heads\/main"/);
 assert.match(workflow, /pino-core-staging-worker-mutation/);
 assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
 assert.match(workflow, /PAP1721_EXISTING_QA_STUDENT_CREATE_PERSON_ONLY_STAGING/);
 assert.match(workflow, /ref: \$\{\{ inputs\.core_sha \}\}/);
 assert.match(workflow, /status=="completed" and \.conclusion=="success"/);
 assert.doesNotMatch(workflow, /--env production|CLOUDFLARE_D1_PRODUCTION|wrangler deploy/);
});
