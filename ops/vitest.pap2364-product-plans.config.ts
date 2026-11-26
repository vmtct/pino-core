import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "../migrations"));
  if(!migrations.some(m=>m.name==="0209_product_plan_catalog.sql"))throw Error("Missing numbered Product Plan catalog migration");

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            MEMBER_MEDIA_BUCKET_IDENTITY: "pino-member-media-test",
            STAFF_REGISTRATION_PII_KEY: "test-registration-pii-key-that-is-at-least-thirty-two-characters",
          },
          r2Buckets: ["MEMBER_MEDIA"],
          d1Databases: ["MIGRATION_REHEARSAL_DB"],
        },
      }),
    ],
    test: {
      exclude: [...configDefaults.exclude, "test/learning-mission*.test.ts", "test/learning-classroom-diary-transition.test.ts"],
      setupFiles: ["./test/setup.ts"],
      include: ["test/bo-shared-views-subscriptions-global.test.ts","test/membership-commercial-spine.test.ts","test/notion-wave1a-identity-commercial-cutover.test.ts","test/open-studio-walkin-billing.test.ts","test/pap1424-bill-draft-cru.test.ts","test/subscription-directory-read.test.ts","test/subscription-projected-completion.test.ts","test/subscription-specialty-mission-eligibility.test.ts"],
    },
  };
});
