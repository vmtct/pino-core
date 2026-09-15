import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["ops/workforce-onboarding-staging-registration.node-test.ts"],
    isolate: true,
  },
});
