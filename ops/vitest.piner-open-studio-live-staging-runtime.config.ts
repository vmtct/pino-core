import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["ops/piner-open-studio-live-staging-fixture.vitest.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    isolate: true,
  },
});
