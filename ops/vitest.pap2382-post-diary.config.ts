/** PAP-2382 dedicated local migration rehearsal; no deployed bindings. */
import path from "node:path";
import {cloudflareTest,readD1Migrations} from "@cloudflare/vitest-pool-workers";
import {defineConfig} from "vitest/config";
import {readPostRevisionRehearsal} from "./pap2400-read-revision-rehearsal";
export default defineConfig(async()=>{
 const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
 const drafts=migrations;
 const revision=await readPostRevisionRehearsal();
 const submit=drafts.find(m=>m.name==="0206_piner_post_workflow.sql");
 if(!submit)throw Error("Post migration drafts missing");
 return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{TEST_MIGRATIONS:migrations.filter(m=>m.name<"0206_"),POST_SUBMIT_DRAFT:submit,POST_REVISION_REHEARSAL:revision,MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"},r2Buckets:["MEMBER_MEDIA"]}})],test:{include:["ops/pap2382-post-diary-d1.vitest.ts"],setupFiles:["./test/setup.ts"]}};
});
