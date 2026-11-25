/** PAP-2382 dedicated local migration rehearsal; no deployed bindings. */
import path from "node:path";
import {cloudflareTest,readD1Migrations} from "@cloudflare/vitest-pool-workers";
import {defineConfig} from "vitest/config";
export default defineConfig(async()=>{
 const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
 const drafts=await readD1Migrations(path.join(import.meta.dirname,"../docs/features/approved"));
 const submit=drafts.find(m=>m.name==="pap2380-post-submit-migration-draft.sql"),diary=drafts.find(m=>m.name==="pap2382-post-diary-claims-migration-draft.sql");
 if(!submit||!diary)throw Error("Post migration drafts missing");
 return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{TEST_MIGRATIONS:migrations,POST_SUBMIT_DRAFT:submit,POST_DIARY_DRAFT:diary,MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"},r2Buckets:["MEMBER_MEDIA"]}})],test:{include:["ops/pap2382-post-diary-d1.vitest.ts"],setupFiles:["./test/setup.ts"]}};
});
