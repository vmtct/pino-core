import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["ops/piner-open-studio-positive-staging-e2e.vitest.ts"],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    isolate: true,
  },
});
