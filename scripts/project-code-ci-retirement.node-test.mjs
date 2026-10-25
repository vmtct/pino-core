import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json",root),"utf8"));
const ci = readFileSync(new URL(".github/workflows/ci.yml",root),"utf8");
test("Core PR admission uses Jira-Key and not legacy Project-Code",()=>{
  assert.match(ci,/scripts\/verify-pr-jira-key\.mjs/);
  assert.doesNotMatch(ci,/verify-pr-project-code|Project-Code metadata/);
});
test("Core CI excludes retired Project-Code project-registry verifier",()=>{
  assert.doesNotMatch(pkg.scripts["verify:feature-contracts"],/verify-slice-care\.mjs/);
  assert.match(pkg.scripts["verify:feature-contracts"],/verify-feature-contracts\.mjs/);
  assert.match(pkg.scripts["verify:feature-contracts"],/verify-delivery-checkpoints\.mjs/);
});
