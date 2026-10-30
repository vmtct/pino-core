import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const script=readFileSync(new URL("./pap1173-staging-timekeeping.mjs",import.meta.url),"utf8");
const workflow=readFileSync(new URL("../.github/workflows/pap1173-salary-staging-timekeeping.yml",import.meta.url),"utf8");
test("Staging only: exact Center, two owned synthetic Staff actors, active assignment IDs",()=>{
  assert.match(script,/https:\/\/bo\.staging\.pinohouse\.art/);
  assert.match(script,/https:\/\/tos\.staging\.pinohouse\.art/);
  assert.match(script,/0199f001-0000-7000-8000-000000000001/);
  assert.match(script,/01a18a2f-ccf1-7481-87bc-5c82fd79b40e/);
  assert.match(script,/01a18a2f-ce14-76e6-af60-6e65c1994d8a/);
  assert.match(script,/PAP1173_STAGING_SELF_TIMEKEEPING_PASS/);
  assert.doesNotMatch(script,/https:\/\/bo\.pinohouse\.art|https:\/\/tos\.pinohouse\.art|INSERT INTO|UPDATE .*SET|Paid|paid=true/);
});
test("Audit-only GHA with issue author and exact-main CI authority",()=>{
  assert.match(workflow,/github\.event\.issue\.user\.login == 'vmtct'/);
  assert.match(workflow,/PAP1173_STAGING_ONLY_SELF_TIMEKEEPING/);
  assert.match(workflow,/PINO_STAGING_STAFF_PASSWORD: \$\{\{ secrets\.PINO_STAGING_STAFF_PASSWORD \}\}/);
  assert.match(workflow,/STAGING_FOUNDER_RECOVERY_PASSWORD: \$\{\{ secrets\.STAGING_FOUNDER_RECOVERY_PASSWORD \}\}/);
  assert.match(workflow,/head_sha/);
  assert.match(workflow,/pino-core-staging-worker-mutation/);
  assert.doesNotMatch(workflow,/CLOUDFLARE_D1_STAGING_WRITE_TOKEN|CLOUDFLARE_API_TOKEN/);
});
