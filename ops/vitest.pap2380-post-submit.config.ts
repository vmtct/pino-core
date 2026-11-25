/** PAP-2380: isolated local rehearsal of unnumbered migration; no deployed binding. */
import path from "node:path";
import {cloudflareTest,readD1Migrations} from "@cloudflare/vitest-pool-workers";
import {defineConfig} from "vitest/config";
export default defineConfig(async()=>{
 const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
 const drafts=await readD1Migrations(path.join(import.meta.dirname,"../docs/features/approved"));
 const draft=drafts.find(m=>m.name==="pap2384-post-workflow-migration-draft.sql");
 if(!draft)throw new Error("PAP-2380 draft not found");
 return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{TEST_MIGRATIONS:migrations,POST_SUBMIT_DRAFT:draft,MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"},r2Buckets:["MEMBER_MEDIA"]}})],test:{include:["ops/pap2380-post-submit-d1.vitest.ts"],setupFiles:["./test/setup.ts"]}};
});
