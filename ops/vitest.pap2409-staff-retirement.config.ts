import path from "node:path";
import { readFileSync } from "node:fs";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig(async()=>{
  const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
  const sql=readFileSync(path.join(import.meta.dirname,"../migrations/0213_staff_foundation_retirement.sql"),"utf8");
  const queries=sql.trim().split(/;\s*(?=(?:--[^\n]*\n\s*)*(?:CREATE |INSERT |DROP ))/).map(s=>s.trim()).filter(Boolean);
  if(queries.length!==14)throw new Error("Unexpected retirement draft statement count: "+queries.length);
  return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{
    TEST_MIGRATIONS:migrations.filter(m=>m.name<"0213_"),STAFF_RETIREMENT_DRAFT:{name:"0213_staff_foundation_retirement.sql",queries},
    MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"
  },d1Databases:["MIGRATION_REHEARSAL_DB"],r2Buckets:["MEMBER_MEDIA"]}})],test:{include:["ops/pap2409-staff-retirement-d1.vitest.ts"],setupFiles:["./test/setup.ts"]}};
});
