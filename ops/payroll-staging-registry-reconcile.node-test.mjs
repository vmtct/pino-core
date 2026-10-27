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

test("issue admission jq guard retains valid predicate structure without process execution", () => {
  const line = workflow.split("\n").find(row => row.includes('jq -e --arg sha "$sha"') && row.includes("Latest exact-main CI not green"));
  assert.ok(line, "CI jq guard line must exist");
  const expression = line.match(/jq -e --arg sha "\$sha" '([^']+)' <<<"\$ci"/)?.[1];
  assert.ok(expression, "extract the jq predicate");
  // Static balanced brackets catch the malformed extra closing bracket in the original workflow.
  const stack = [];
  const pairs = { "]": "[", ")": "(" };
  let quoted = false;
  for (const char of expression) {
    if (char === '"') { quoted = !quoted; continue; }
    if (quoted) continue;
    if (char === "[" || char === "(") stack.push(char);
    else if (char === "]" || char === ")") assert.equal(stack.pop(), pairs[char], "balanced jq expression");
  }
  assert.equal(quoted, false, "closed jq double-quoted strings");
  assert.equal(stack.length, 0, "balanced jq expression with no trailing close");
  assert.match(expression, /^\[\.workflow_runs\[\]\|select\(\.head_sha==\$sha\)\]/, "filter only exact HEAD SHA");
  assert.match(expression, /\|\s*sort_by\(/, "sort CI runs before selecting last");
  assert.match(expression, /\|\s*last\s*\|/, "evaluate latest CI only");
  assert.match(expression, /\.status=="completed"/, "reject in-progress CI");
  assert.match(expression, /\.conclusion=="success"/, "reject failed CI");
  assert.match(expression, /\.head_sha==\$sha/, "check SHA again after selecting latest");
});
