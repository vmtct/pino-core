import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
const workflow=readFileSync(".github/workflows/pap2033-wish-center-staging.yml","utf8");
const operator=readFileSync("ops/pap2033-wish-center-staging.ts","utf8");
test("fixed staging fixture only, protected dispatch and shared writer concurrency",()=>{
 for(const s of ["workflow_dispatch:","pino-core-staging-worker-mutation","cancel-in-progress: false","CLOUDFLARE_D1_STAGING_WRITE_TOKEN","PAP2033_STAGING_WISH_QA_CENTER_ONLY","Verify live Cloudflare Staging deployment SHA","Recheck exact Main","100","pino-core-staging"]) assert.ok(workflow.includes(s),s);
 assert.doesNotMatch(workflow,/wrangler deploy|migrations apply|--env production/);
 assert.ok(operator.includes('key: "pap2033-wish-qa"'));
 assert.ok(operator.includes("verifyFixtureReceipt(db, existing.id)"));
 assert.ok(operator.includes("verifyFixtureReceipt(db, actual.id)"));
 assert.ok(operator.includes("D1AtomicWriter(db).commit"));
 assert.doesNotMatch(operator,/UPDATE centers|DELETE FROM centers|DROP TABLE/);
});
