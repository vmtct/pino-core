// PAP-2392 · isolated local candidate only; remove draft binding once numbered.
import path from "node:path";
import { readFileSync } from "node:fs";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
export default defineConfig(async()=>{
  const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
  const sql=readFileSync(path.join(import.meta.dirname,"pap2392-inactive-staff-affiliation-draft.sql"),"utf8");
  const queries=sql.replace(/^--.*$/gm,"").trim().split(/;\s*(?=CREATE |ALTER |DROP )/).map(s=>s.trim()).filter(Boolean);
  if(queries.length!==4)throw new Error("Unexpected inactive Staff draft statement count: "+queries.length);
  return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{
    TEST_MIGRATIONS:[...migrations,{name:"pap2392-inactive-staff-affiliation-draft.sql",queries}],
    MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"
  },d1Databases:["MIGRATION_REHEARSAL_DB"],r2Buckets:["MEMBER_MEDIA"]}})],test:{include:["test/pap2358-*.test.ts","test/pap1536-staff-center-directory-read.test.ts","test/workforce-identity-foundation.test.ts","test/staff-registration.test.ts","test/staff-onboarding.test.ts", "test/workforce-shift-operations.test.ts","test/pap751-duty-roster-evidence.test.ts","test/workforce-weekly-shift-planning-transport.test.ts","test/payroll-settlement-bo.test.ts","test/daily-payroll-bo.test.ts"],setupFiles:["./test/setup.ts"]}};
});
