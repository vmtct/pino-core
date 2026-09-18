import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const files = [
  ".github/workflows/pre-ga-production-local-auth-verification.yml",
  ".github/workflows/pre-ga-production-reset.yml",
  ".github/workflows/pre-ga-staging-reset-rehearsal.yml",
  ".github/workflows/pre-ga-recovery-watchdog.yml",
];

test("PRE_GA workflows are retired and cannot mutate", () => {
  for (const file of files) {
    const text = readFileSync(new URL(file, root), "utf8");
    const header = text.split("permissions:")[0];
    assert.match(text, /^name: "\[RETIRED\] PRE_GA/m, file);
    assert.match(header, /on:\n  workflow_dispatch:/, file);
    assert.doesNotMatch(header, /\n  issues:/, file);
    assert.doesNotMatch(header, /\n  workflow_run:/, file);
    assert.match(text, /    if: \${{ false }} # PRE_GA_RETIREMENT/, file);
  }
});

const activeWorkflows = [
  ".github/workflows/production-runtime-secret-bootstrap.yml",
  ".github/workflows/open-studio-core-staging-deploy.yml",
];

test("active delivery workflows do not depend on retired PRE_GA lineage", () => {
  for (const file of activeWorkflows) {
    const text = readFileSync(new URL(file, root), "utf8");
    assert.doesNotMatch(text, /pre-ga-(production-reset|staging-reset-rehearsal)\.yml/, file);
    assert.doesNotMatch(text, /STAGING_RESET_RUN_ID/, file);
    assert.doesNotMatch(text, /PRE_GA_(PRODUCTION_RESET|STAGING_RESET)/, file);
  }
});
