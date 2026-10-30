import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const body=readFileSync(new URL("./pap1173-staging-fixture-actors.mjs",import.meta.url),"utf8");
const yml=readFileSync(new URL("../.github/workflows/pap1173-salary-staging-actors.yml",import.meta.url),"utf8");

test("PAP-1173 fixture script is Staging-only and exact isolated Salary Center",()=>{
  assert.match(body,/bo\.staging\.pinohouse\.art/);
  assert.match(body,/tos\.staging\.pinohouse\.art/);
  assert.match(body,/pino-team-os-staging\.minhtri-van42\.workers\.dev/);
  assert.match(body,/0199f001-0000-7000-8000-000000000001/);
  assert.doesNotMatch(body,/https:\/\/bo\.pinohouse\.art|https:\/\/tos\.pinohouse\.art|D1RestDatabase|INSERT INTO|DELETE FROM|paidMinor.*=/);
  assert.match(body,/PINO_FIXTURE_APPROVED===.PAP-1173./);
  assert.match(body,/requireSuccess\(review,"APPROVE_SYNTHETIC_STAFF",201\)/);
});

test("PAP-1173 GHA gates mutation to explicitly approved exact-main CI, managed secrets, and verified issue author",()=>{
  assert.match(yml,/github\.event\.issue\.user\.login == 'vmtct'/);
  assert.match(yml,/PAP1173_STAGING_ONLY_TWO_SYNTHETIC_STAFF_ACCOUNTS/);
  assert.match(yml,/STAGING_FOUNDER_RECOVERY_PASSWORD: \$\{\{ secrets\.STAGING_FOUNDER_RECOVERY_PASSWORD \}\}/);
  assert.match(yml,/PINO_STAGING_STAFF_PASSWORD: \$\{\{ secrets\.PINO_STAGING_STAFF_PASSWORD \}\}/);
  assert.match(yml,/pino-core-staging-worker-mutation/);
  assert.match(yml,/head_sha/);
  assert.match(yml,/PINO_CORE_SHA/);
  assert.doesNotMatch(yml,/CLOUDFLARE_D1_STAGING_WRITE_TOKEN|CLOUDFLARE_API_TOKEN|production-release/);
});
