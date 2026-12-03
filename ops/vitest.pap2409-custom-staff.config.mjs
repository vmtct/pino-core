import path from "node:path";
import {cloudflareTest,readD1Migrations} from "@cloudflare/vitest-pool-workers";
import {defineConfig} from "vitest/config";

/** Local D1 test binding only. Use the exact numbered migration parser. */
export default defineConfig(async()=>{
 const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
 const predecessor=migrations.filter(m=>m.name<"0220_");
 if(predecessor.at(-1)?.name!=="0219_workforce_checkout_photo_evidence.sql")throw new Error("Unexpected rehearsal predecessor");
 const candidate=migrations.find(m=>m.name==="0220_staff_custom_role_identity.sql");
 if(!candidate)throw new Error("Missing MIG-0220");
 return {
  plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{
   bindings:{TEST_MIGRATIONS:predecessor,STAFF_CUSTOM_DRAFT:candidate,
    MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"},
   d1Databases:["MIGRATION_REHEARSAL_DB"],r2Buckets:["MEMBER_MEDIA"]
  }})],
  test:{include:["ops/pap2409-custom-staff-d1.vitest.mjs"],setupFiles:["./test/setup.ts"]}
 };
});
