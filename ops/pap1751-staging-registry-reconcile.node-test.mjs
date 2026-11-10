// PAP-1751 security admission — pure, offline negative tests. Never accesses Staging.
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { APPROVED_MISSING_KEYS, validateExactStagingDelta } from "./pap1751-staging-registry-reconcile.ts";

const source = readFileSync(new URL("./pap1751-staging-registry-reconcile.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/pap1751-staging-permission-reconcile.yml", import.meta.url), "utf8");
const sorted = values => [...values].sort();
const persisted = ["a.one", "b.two"];
const current = [...persisted, ...APPROVED_MISSING_KEYS];

test("only exact two-key source delta passes guarded admission preflight", () => {
  assert.deepEqual(APPROVED_MISSING_KEYS, ["pinoria.tv.visibility.list","pinoria.tv.visibility.manage"]);
  assert.equal(APPROVED_MISSING_KEYS.length, 2);
  assert.equal(new Set(APPROVED_MISSING_KEYS).size, 2);
  assert.deepEqual(validateExactStagingDelta(current, persisted), sorted(APPROVED_MISSING_KEYS));
  assert.deepEqual(validateExactStagingDelta([...current].reverse(), [...persisted].reverse()), sorted(APPROVED_MISSING_KEYS));
});

test("fail closed for extra missing, partial prior reconciliation and stale source", () => {
  assert.throws(() => validateExactStagingDelta([...current, "unapproved.manage"], persisted), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactStagingDelta(current, [...persisted, APPROVED_MISSING_KEYS[0]]), /UNEXPECTED_MISSING_SET/);
  assert.throws(() => validateExactStagingDelta(persisted, persisted), /SOURCE_APPROVED_KEY_MISSING/);
  assert.throws(() => validateExactStagingDelta(current, [...persisted, "legacy.unknown"]), /UNKNOWN_PERSISTED_KEY/);
  assert.throws(() => validateExactStagingDelta([...current, "a.one"], persisted), /SOURCE_DUPLICATE_KEY/);
  assert.throws(() => validateExactStagingDelta(current, ["a.one", "a.one"]), /PERSISTED_DUPLICATE_KEY/);
});

test("the Staging mutation invokes only the existing atomic code-owned registry writer", () => {
  assert.match(source, /ensurePermissionRegistry\(db, context\)/);
  assert.match(source, /PAP1751_STAGING_PERMISSION_ADMISSION/);
  assert.match(source, /PINO_TARGET_ENV === "staging"/);
  assert.match(source, /EXACT_SHA_REQUIRED/);
  assert.doesNotMatch(source, /node:child_process|execFileSync|spawnSync|spawn\(/);
  assert.match(source, /validateExactStagingDelta\(source, before\)/);
  assert.match(source, /ROLE_GRANTS_CHANGED/);
  assert.match(source, /ASSIGNMENTS_CHANGED/);
  assert.match(source, /OWN_REGISTRY_AUDIT_NOT_FOUND/);
  assert.doesNotMatch(source, /INSERT INTO access_permissions|DELETE FROM access_role_permissions|INSERT INTO access_role_permissions|UPDATE access_roles/i);
});

test("workflow requires exact main, successful trusted CI, Founder actor, staging secret and serial writer lease", () => {
  assert.match(workflow, /test "\$GITHUB_ACTOR" = "vmtct"/);
  assert.match(workflow, /PAP1751/);
  assert.match(workflow, /RECONCILE_PAP1751_STAGING_TV_VISIBILITY_EXACT_TWO_PERMISSION_IDENTITIES_ONLY/);
  assert.match(workflow, /pino-core-staging-worker-mutation/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow, /head_sha=/);
  assert.match(workflow, /git rev-parse HEAD/);
  assert.match(workflow, /ADMISSION_INPUT: \$\{\{ inputs\.admission \}\}/);
  assert.doesNotMatch(workflow, /test "\$\{\{ inputs\.admission \}\}"/);
  assert.match(workflow, /status=="completed" and .conclusion=="success"/);
  assert.match(workflow, /PINO_TARGET_ENV: staging/);
  assert.match(workflow, /node --import tsx --test ops\/pap1751-staging-registry-reconcile\.node-test\.mjs/);
  assert.doesNotMatch(workflow, /wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION|workflow_call/);
});
