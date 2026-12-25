import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    ignores: [
      "node_modules/**",
      ".wrangler/**",
      "coverage/**",
      "worker-configuration.d.ts",
      "vitest.learning.local.config.ts",
      "eslint.config.js",
      "scripts/**",
      "ops/**/*.mjs",
      "migrations/verify_0117_mission_local.mjs",
      "ops/pap672-*.cjs",
    "ops/pap675-*.cjs",
      "tools/codex-control-plane-runner/**/*.mjs",
      "tools/feature-monitor/**/*.js",
    ],
  },
  {
    files: ["docs/api-registry.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
    rules: { ...tseslint.configs.disableTypeChecked.rules },
    languageOptions: {
      parserOptions: { project: false, projectService: false },
      globals: { process: "readonly", console: "readonly" },
    },
  },
  {
    // Native Node .mjs tests are linted, but do not belong to TypeScript projectService.
    files: ["test/*.node-test.mjs", "test/**/*.node-test.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
    // Explicit typed-rule disablement also covers root-level test files on Linux CI.
    rules: { ...tseslint.configs.disableTypeChecked.rules },
    languageOptions: {
      parserOptions: { project: false, projectService: false },
      globals: {URL: "readonly", btoa: "readonly"},
    },
  },
  {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
);
