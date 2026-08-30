import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["ops/pinoria-companion-ritual-staging-access-probe.vitest.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    isolate: true,
  },
});
