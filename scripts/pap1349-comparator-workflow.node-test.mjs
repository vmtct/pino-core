import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const workflow = fs.readFileSync(".github/workflows/pap1349-staging-comparator.yml", "utf8");
const operator = fs.readFileSync("ops/pap1349-comparator-center-staging.ts", "utf8");
const stagingConfig = fs.readFileSync("ops/wrangler.workforce-onboarding-staging.jsonc", "utf8");

test("execution is explicit Founder dispatch only, serialized and staging-only", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github\.actor == 'vmtct'/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /inputs\.confirmation == 'PAP1349_STAGING_E2E_COMPARATOR_ONLY'/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /pull-requests: read/);
  assert.doesNotMatch(workflow, /on:\s*push:/);
  assert.doesNotMatch(workflow, /wrangler deploy|migrations apply|secret put|--env production/);
  assert.match(stagingConfig, /"database_name": "pino-core-staging"/);
  assert.match(stagingConfig, /"database_id": "a1eb92f1-66b8-4f03-a01b-73dfec1480f4"/);
  assert.match(operator, /remoteBindings: true, persist: false, envFiles: \[\]/);
});

test("exact main and trusted push CI are checked, including immediately before mutation", () => {
  assert.match(workflow, /gh api "repos\/\$GITHUB_REPOSITORY\/commits\/main"/);
  assert.match(workflow, /actions\/workflows\/ci\.yml\/runs/);
  assert.match(workflow, /\.event=="push"/);
  assert.match(workflow, /\.conclusion=="success"/);
  assert.match(workflow, /Revalidate current main and STAGING D1 identity/);
  assert.match(workflow, /test "\$\(gh api "repos\/\$GITHUB_REPOSITORY\/commits\/main" --jq \.sha\)" = "\$CORE_SHA"/);
});

test("writer cannot accept arbitrary Center, and batches Center, receipt and audit", () => {
  assert.match(operator, /key: "e2e-comparator"/);
  assert.match(operator, /displayName: "\[E2E\] Comparator"/);
  assert.match(operator, /async function provisionPap1349ComparatorCenter\(/);
  assert.match(operator, /D1AtomicWriter\(db\)\.commit\(\[centerRepo\.prepareInsert\(center\), receipt, new AuditRepository\(db\)\.prepareAppend\(event\)\]\)/);
  assert.match(operator, /PAP1349_CENTER_MEANING_CONFLICT_/);
  assert.match(operator, /PAP1349_POSTCOMMIT_CENTER_DRIFT/);
  assert.doesNotMatch(operator, /UPDATE centers|DELETE FROM centers|DROP TABLE|production D1/);
});

test("PAP-1349 artifact keeps the exact validated receipt object, never jq Boolean", () => {
  // Exact approved jq filter, checked without spawning external programs.
  // PAP reviewer-adapter structural authority disallows subprocess launches
  // inside repository tests unless independently registered: do not weaken it.
  const match = workflow.match(/\|\s*jq -e --arg sha "\$CORE_SHA" '([\s\S]*?)'\s*>\s*pap1349-receipt\.json/);
  assert.ok(match, "receipt must be produced by the fail-closed jq source filter");
  const normalized = match[1].replace(/\s+/g, " ").trim();
  const expected = [
    "select( .status==\"PASS\" and",
    "(.transition==\"CREATED\" or .transition==\"EXISTING\" or .transition==\"REPLAYED\") and",
    ".centerKey==\"e2e-comparator\" and",
    ".coreSha==$sha and",
    ".auditAction==\"PLT_PAP1349_STAGING_COMPARATOR_CENTER_BOOTSTRAPPED\" and",
    '(.centerId|test("^[0-9a-fA-F-]{36}$")) )',
  ].join(" ");
  assert.equal(normalized, expected, "no missing receipt predicate or Boolean-only output");
  assert.doesNotMatch(workflow, /jq -e --arg sha "\$CORE_SHA" '\s*\.status==/);
  assert.match(workflow, /name: pap1349-staging-comparator-receipt/);
  assert.match(workflow, /path: pap1349-receipt\.json/);
});
