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
