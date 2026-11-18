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

test("uses established fixed-scope D1 REST adapter, not remote Worker session",()=>{
 assert.ok(operator.includes('import { createD1RestDatabase } from "./d1-rest-database"'));
 assert.ok(operator.includes('databaseId:STAGING_D1_ID,token'));
 assert.ok(operator.includes('a1eb92f1-66b8-4f03-a01b-73dfec1480f4'));
 assert.doesNotMatch(operator,/getPlatformProxy|remoteBindings/);
 assert.ok(workflow.includes('CLOUDFLARE_D1_STAGING_WRITE_TOKEN'));
});