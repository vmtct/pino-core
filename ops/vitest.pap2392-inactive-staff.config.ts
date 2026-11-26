// PAP-2392: actual numbered migration and representative populated predecessor upgrade.
import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
export default defineConfig(async()=>{
  const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
  if(migrations.at(-1)?.name!=="0210_inactive_manual_staff_affiliation.sql")throw Error("Missing exact numbered Staff migration");
  return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{
    TEST_MIGRATIONS:migrations,
    MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"
  },d1Databases:["MIGRATION_REHEARSAL_DB"],r2Buckets:["MEMBER_MEDIA"]}})],test:{include:["test/pap2358-*.test.ts","test/pap2392-inactive-staff-populated.test.ts","test/pap1536-staff-center-directory-read.test.ts","test/workforce-identity-foundation.test.ts","test/staff-registration.test.ts","test/staff-onboarding.test.ts","test/workforce-shift-operations.test.ts","test/pap751-duty-roster-evidence.test.ts","test/workforce-weekly-shift-planning-transport.test.ts","test/payroll-settlement-bo.test.ts","test/daily-payroll-bo.test.ts"],setupFiles:["./test/setup.ts"]}};
});