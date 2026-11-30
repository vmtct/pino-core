import path from "node:path";
import {cloudflareTest,readD1Migrations} from "@cloudflare/vitest-pool-workers";
import {defineConfig} from "vitest/config";
// Explicit local default Wrangler environment only. No remote or staging bindings.
export default defineConfig(async()=>{
 const migrations=await readD1Migrations(path.join(import.meta.dirname,"../../migrations"));
 return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{
 TEST_MIGRATIONS:migrations,MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",
 STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"
 },r2Buckets:["MEMBER_MEDIA"],d1Databases:["MIGRATION_REHEARSAL_DB"]}})],
 test:{include:["ops/fixtures/pap2468-local-post-recipe.vitest.ts"],setupFiles:["./test/setup.ts"]}};
});
