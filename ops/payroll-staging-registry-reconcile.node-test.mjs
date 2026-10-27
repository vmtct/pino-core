import { readFileSync } from "node:fs";
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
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

test("issue admission jq gate accepts only latest green CI at the exact main SHA", (t) => {
  const line = workflow.split("\n").find(row => row.includes('jq -e --arg sha "$sha"') && row.includes("Latest exact-main CI not green"));
  assert.ok(line, "CI jq guard line must exist");
  const expression = line.match(/jq -e --arg sha "\\$sha" '([^']+)' <<<"\\$ci"/)?.[1];
  assert.ok(expression, "extract the actual jq workflow predicate");
  const sha = "a".repeat(40);
  const run = (runs) => spawnSync("jq", ["-e", "--arg", "sha", sha, expression], {
    input: JSON.stringify({ workflow_runs: runs }), encoding: "utf8",
  });
  const installed = spawnSync("jq", ["--version"], { encoding: "utf8" });
  if (installed.error?.code === "ENOENT") { t.skip("jq binary unavailable outside GitHub Linux runner"); return; }
  assert.equal(installed.status, 0);
  assert.equal(run([{ head_sha: sha, updated_at: "2026-10-26T00:00:00Z", status: "completed", conclusion: "success" }]).status, 0, "accept exact SHA and green CI");
  assert.notEqual(run([{ head_sha: sha, updated_at: "2026-10-27T00:00:00Z", status: "completed", conclusion: "failure" }]).status, 0, "reject failed CI");
  assert.notEqual(run([{ head_sha: sha, updated_at: "2026-10-27T00:00:00Z", status: "in_progress", conclusion: null }]).status, 0, "reject pending CI");
  assert.notEqual(run([{ head_sha: "b".repeat(40), status: "completed", conclusion: "success" }]).status, 0, "reject wrong SHA");
  assert.notEqual(run([]).status, 0, "reject missing CI");
  assert.notEqual(run([
    { head_sha: sha, updated_at: "2026-10-26T00:00:00Z", status: "completed", conclusion: "success" },
    { head_sha: sha, updated_at: "2026-10-27T00:00:00Z", status: "completed", conclusion: "failure" },
  ]).status, 0, "latest CI must be green, not merely any historical CI");
});
