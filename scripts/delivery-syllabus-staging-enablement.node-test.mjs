import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fixture=readFileSync(new URL("../ops/delivery-syllabus-staging-fixture.ts",import.meta.url),"utf8");
const fixtureWorkflow=readFileSync(new URL("../.github/workflows/delivery-syllabus-staging-fixture.yml",import.meta.url),"utf8");
const e2eWorkflow=readFileSync(new URL("../.github/workflows/delivery-syllabus-cross-runtime-staging-e2e.yml",import.meta.url),"utf8");
const e2eAuthority=readFileSync(new URL("./assert-delivery-syllabus-cross-runtime-staging-authority.sh",import.meta.url),"utf8");

assert.match(fixture,/Staging exact V1/);
assert.match(fixture,/Staging newer V2/);
assert.match(fixture,/learning_syllabus_version_id/);
assert.match(fixture,/0199f001-0000-7000-8000-000000000004/);
assert.match(fixture,/verifyPersistedFixture/);
assert.match(fixture,/await db\.batch\(\[\s*db\.prepare\("INSERT INTO learning_syllabus_versions[\s\S]*Staging exact V1[\s\S]*Staging newer V2[\s\S]*\]\);/);
assert.match(fixtureWorkflow,/RUN_DELIVERY_SYLLABUS_STAGING_FIXTURE/);
assert.match(fixtureWorkflow,/CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
assert.match(fixtureWorkflow,/npx tsx ops\/delivery-syllabus-staging-fixture\.ts/);
assert.match(e2eWorkflow,/RUN_DELIVERY_SYLLABUS_CROSS_RUNTIME_STAGING_E2E/);
assert.match(e2eWorkflow,/delivery-syllabus-staging-probe@pino\.invalid/);
assert.match(e2eWorkflow,/learningSyllabusVersionId/);
assert.match(e2eWorkflow,/Staging exact V1/);
assert.match(e2eWorkflow,/Staging newer V2/);
assert.match(e2eWorkflow,/No Production mutation was performed/);
assert.equal((e2eWorkflow.match(/assert-delivery-syllabus-cross-runtime-staging-authority\.sh/g)??[]).length,2);
assert.match(e2eAuthority,/assert-live-issue-authority\.sh/);
assert.match(e2eAuthority,/Team staging deployment changed/);
assert.match(e2eAuthority,/Core staging deployment changed/);
assert.doesNotMatch(e2eWorkflow,/wrangler\s+(?:deploy|versions deploy).*production/i);
console.log("DELIVERY_SYLLABUS_STAGING_ENABLEMENT_STATIC=PASS");
