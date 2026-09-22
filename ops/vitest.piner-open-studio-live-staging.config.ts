import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "ops/piner-open-studio-live-staging-guards.test.ts",
      "ops/piner-open-studio-live-staging-governance.check.ts",
    ],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    isolate: true,
  },
});
