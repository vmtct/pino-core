import path from "node:path";
import { readFileSync } from "node:fs";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig(async()=>{
  const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
  const sql=readFileSync(path.join(import.meta.dirname,"../migrations/0207_staff_foundation_role.sql"),"utf8");
  // Candidate statements are top-level CREATE/INSERT/DROP, trigger bodies stay intact.
  const queries=sql.trim().split(/;\s*(?=CREATE |INSERT |DROP )/).map(s=>s.trim()).filter(Boolean);
  if(queries.length!==12)throw new Error("Unexpected Staff foundation candidate statement count: "+queries.length);
  return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{
    TEST_MIGRATIONS:migrations.filter(m=>m.name<"0207_"),STAFF_FOUNDATION_DRAFT:{name:"0207_staff_foundation_role.sql",queries},
    MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"
  },d1Databases:["MIGRATION_REHEARSAL_DB"],r2Buckets:["MEMBER_MEDIA"]}})],test:{include:["ops/pap2385-staff-foundation-d1.vitest.ts","ops/pap2385-staff-foundation-provisioning.vitest.ts","ops/pap2385-staff-foundation-guards.vitest.ts"],setupFiles:["./test/setup.ts"]}};
});
