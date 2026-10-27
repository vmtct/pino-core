import { readFileSync } from "node:fs";
import { test } from "node:test";
import { strict as assert } from "node:assert";
const source = readFileSync(new URL("./payroll-staging-registry-reconcile.ts", import.meta.url), "utf8");
const workflow = readFileSync(new URL("../.github/workflows/payroll-staging-permission-reconcile.yml", import.meta.url), "utf8");
test("payroll registry preflight is staging-only and fails closed", () => {
  assert.match(source, /PINO_PAYROLL_STAGE_ADMISSION/);
  assert.match(source, /RECONCILE_PAYROLL_PERMISSION_IDENTITIES_STAGING_ONLY/);
  assert.match(source, /ensurePermissionRegistry\(db, createRequestContext\("staging"\)\)/);
  assert.match(source, /grantsAfter !== grantsBefore/);
  assert.doesNotMatch(source, /INSERT INTO access_role_permissions|UPDATE access_role_permissions|DELETE FROM access_role_permissions/);
  assert.doesNotMatch(source, /INSERT INTO workforce_staff_compensation_history/);
});
test("issue workflow requires owned authorization, main SHA, CI and secret", () => {
  assert.match(workflow, /github.event.issue.user.login == 'vmtct'/);
  assert.match(workflow, /assert-live-issue-authority.sh/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow, /head_sha/);
  assert.match(workflow, /status=="completed" and .conclusion=="success"/);
  assert.doesNotMatch(workflow, /wrangler deploy|--env production|CLOUDFLARE_D1_PRODUCTION/);
});
