import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import test from "node:test";
import {
  TARGET_FILENAME,
  canonicalMigrationChain,
  verifyPostflightLedger,
  verifyResetConfig,
} from "./pre-ga-production-reset.mjs";

const workflowPath = ".github/workflows/pre-ga-production-reset.yml";
const preGaRecoveryWatchdogPath = '.github/workflows/pre-ga-recovery-watchdog.yml';
const stagingWorkflowPath = ".github/workflows/pre-ga-staging-reset-rehearsal.yml";
const migration0060WorkflowPath = ".github/workflows/core-production-migrations-0060-0077.yml";
const migration0078WorkflowPath = ".github/workflows/core-production-migration-0078.yml";
const coreProductionReleaseWorkflowPath = ".github/workflows/core-production-release.yml";
const productionSecretBootstrapWorkflowPath = ".github/workflows/production-runtime-secret-bootstrap.yml";
const week36ReconciliationWorkflowPath = ".github/workflows/prod-week36-off-reconciliation.yml";
const operator = fs.readFileSync("ops/pre-ga-reset.ts", "utf8");
const restAdapter = fs.readFileSync("ops/d1-rest-database.ts", "utf8");
const resetConfig = JSON.parse(fs.readFileSync("ops/wrangler.pre-ga-production-reset.jsonc", "utf8"));
const stagingResetConfig = JSON.parse(fs.readFileSync("ops/wrangler.pre-ga-staging-reset.jsonc", "utf8"));
const canonicalConfig = JSON.parse(fs.readFileSync("wrangler.jsonc", "utf8"));

function canonicalFiles() {
  return fs.readdirSync("migrations");
}

test("canonical reset chain is exact 0001 through 0080", () => {
  const chain = canonicalMigrationChain(canonicalFiles());
  assert.equal(chain.length, 80);
  assert.equal(chain[0].id, 1);
  assert.equal(chain.at(-1)?.id, 80);
  assert.equal(chain.at(-1)?.name, TARGET_FILENAME);
});

test("canonical reset chain rejects gaps and duplicate numbers", () => {
  const files = canonicalFiles();
  assert.throws(() => canonicalMigrationChain(files.filter((name) => !name.startsWith("0042_"))), /0042.*missing/i);
  const duplicate = [...files, files.find((name) => name.startsWith("0042_"))?.replace("0042_", "0042_duplicate_")];
  assert.throws(() => canonicalMigrationChain(duplicate.filter(Boolean)), /Duplicate canonical migration 0042/);
});

test("postflight ledger must exactly match canonical id and filename sequence", () => {
  const expected = canonicalMigrationChain(canonicalFiles());
  const payload = [{ results: expected.map((row) => ({ id: row.id, name: row.name })) }];
  assert.deepEqual(verifyPostflightLedger(payload, canonicalFiles()), {
    state: "PASS",
    head: TARGET_FILENAME,
    rows: 80,
  });
  const wrong = structuredClone(payload);
  wrong[0].results[79].name = "0080_wrong.sql";
  assert.throws(() => verifyPostflightLedger(wrong, canonicalFiles()), /ledger drift/i);
});

test("reset-only config must match canonical production D1 exactly", () => {
  const verdict = verifyResetConfig(canonicalConfig, resetConfig, "production");
  assert.equal(verdict.state, "PASS");
  assert.equal(verdict.databaseName, "pino-core-prod");
  assert.equal(verdict.databaseId, "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71");
});

test("reset-only config must match canonical staging D1 exactly", () => {
  const verdict = verifyResetConfig(canonicalConfig, stagingResetConfig, "staging");
  assert.equal(verdict.state, "PASS");
  assert.equal(verdict.databaseName, "pino-core-staging");
  assert.equal(verdict.databaseId, "a1eb92f1-66b8-4f03-a01b-73dfec1480f4");
});

test("staging reset serializes with runtime evidence without issue fan-out contention", () => {
  const reset = fs.readFileSync(stagingWorkflowPath, "utf8");
  const runtime = fs.readFileSync(".github/workflows/open-studio-core-staging-deploy.yml", "utf8");
  const shared = "'pino-core-staging-worker-mutation'";
  assert.match(reset, /group: \$\{\{ github\.event\.issue\.title == '\[GPT\] PRE_GA staging reset rehearsal' && 'pino-core-staging-worker-mutation' \|\| format\('\{0\}-\{1\}', github\.workflow, github\.run_id\) \}\}/);
  assert.match(reset, /cancel-in-progress: false/);
  assert.ok(reset.includes(shared));
  assert.ok(runtime.includes(shared));
  assert.match(runtime, /github\.event\.issue\.title == '\[GPT\] Open Studio Core staging deploy'/);
});

test("operator uses exact-target D1 REST and atomic batch wipe without Worker remote sessions", () => {
  assert.match(operator, /wrangler\.pre-ga-staging-reset\.jsonc/);
  assert.match(operator, /wrangler\.pre-ga-production-reset\.jsonc/);
  assert.match(operator, /createD1RestDatabase/);
  assert.doesNotMatch(operator, /getPlatformProxy|remoteBindings/);
  assert.match(operator, /db\.batch\(statements\.map/);
  assert.match(operator, /PRE_GA_RESET_DATABASE_NAME_MISMATCH/);
  assert.match(operator, /PRE_GA_RESET_DATABASE_ID_MISMATCH/);
  assert.match(operator, /PRAGMA defer_foreign_keys = on/);
  assert.match(operator, /DROP VIEW IF EXISTS/);
  assert.match(operator, /DROP TABLE IF EXISTS/);
  assert.match(operator, /PRE_GA_RESET_MIGRATION_LEDGER_MISSING/);
  assert.match(operator, /PRE_GA_RESET_SCHEMA_NOT_EMPTY/);
  assert.match(restAdapter, /api\.cloudflare\.com\/client\/v4\/accounts/);
  assert.match(restAdapter, /\/d1\/database\/.*\/query/);
  assert.match(restAdapter, /Authorization/);
  assert.match(restAdapter, /batch/);
  assert.doesNotMatch(operator, /secret put|versions deploy|wrangler deploy/);
});

test("operator reuses canonical Center bootstrap ownership after migrations", () => {
  assert.match(operator, /ensureInitialCenter/);
  assert.match(operator, /D1CenterRepository/);
  assert.match(operator, /matchesInitialCenterMeaning/);
  assert.match(operator, /INITIAL_CENTER_MEANING/);
});

test("reset configs expose only their canonical D1 binding", () => {
  for (const config of [stagingResetConfig, resetConfig]) {
    assert.deepEqual(Object.keys(config).sort(), ["$schema", "compatibility_date", "d1_databases"].sort());
    assert.equal(config.d1_databases[0].remote, true);
  }
});

test("workflow requires one exact Founder reset authorization and live #600 lifecycle authority", () => {
  const workflow = fs.readFileSync(workflowPath, "utf8");
  assert.match(workflow, /\[GPT\] PRE_GA production reset release/);
  assert.match(workflow, /TARGET_ENVIRONMENT/);
  assert.match(workflow, /D1_DATABASE_NAME/);
  assert.match(workflow, /D1_DATABASE_ID/);
  assert.match(workflow, /FOUNDER_DECISION_ISSUE/);
  assert.match(workflow, /STAGING_RESET_RUN_ID/);
  assert.match(workflow, /STAGING_CORE_RUNTIME_RUN_ID/);
  assert.match(workflow, /CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN/);
  assert.match(workflow, /CF_WORKER_READ_TOKEN: \${{ secrets\.CLOUDFLARE_API_TOKEN }}/);
  assert.match(workflow, /CLOUDFLARE_API_TOKEN: \${{ secrets\.CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN }}/);
  assert.match(workflow, /CONFIRM:\[\[:space:\]\]\*RESET_PRE_GA_PRODUCTION/);
  assert.match(workflow, /issues\/600/);
  assert.match(workflow, /PRE_GA_RESETTABLE/);
  assert.match(workflow, /disposable\/mock/);
  assert.match(workflow, /issues\/600\/comments\?per_page=100/);
  assert.ok((workflow.match(/Production is explicitly \*\*LIVE_DURABLE\*\*/g) ?? []).length >= 2);
  assert.match(workflow, /GITHUB_RUN_ATTEMPT/);
  assert.match(workflow, /issues\/\$\{ISSUE_NUMBER\}\/comments\?per_page=100/);
  assert.ok((workflow.match(/contains\("PRE_GA_PRODUCTION_RESET: \*\*PASS\*\*"\)/g) ?? []).length >= 2);
  assert.match(workflow, /actions\/workflows\/ci\.yml\/runs/);
  assert.match(workflow, /merge_commit_sha/);
  assert.match(workflow, /pre-ga-staging-reset-rehearsal\.yml/);
  assert.match(workflow, /actions\/runs\/\$\{staging_run_id\}\/jobs/);
  assert.match(workflow, /\.name == "reset" and \.conclusion == "success"/);
  assert.match(workflow, /open-studio-core-staging-deploy\.yml/);
  assert.match(workflow, /staging_runtime_run_id/);
  assert.match(workflow, /\.run_attempt == 1/);
  assert.match(workflow, /\.updated_at \/\/ \.run_started_at \/\/ \.created_at/);
  assert.match(workflow, /reset_completed/);
  assert.match(workflow, /\.name == "deploy" and \.conclusion == "success"/);
  assert.match(workflow, /latest_staging_reset_id/);
  assert.match(workflow, /Selected staging reset is superseded by a newer exact-SHA reset attempt/);
  assert.match(workflow, /latest_runtime_id/);
  assert.match(workflow, /Selected Core staging runtime evidence is superseded by a newer post-reset runtime attempt/);
  assert.match(workflow, /runtime_issue_number/);
  assert.match(workflow, /runtime_reset_lines/);
  assert.match(workflow, /Core staging runtime request does not bind the selected STAGING_RESET_RUN_ID/);
  assert.match(workflow, /runtime_issue_body_with_sentinel=.*__PINO_BODY_SENTINEL__/);
  assert.match(workflow, /runtime_issue_body=.*runtime_issue_body_with_sentinel%__PINO_BODY_SENTINEL__/);
  assert.doesNotMatch(workflow, /runtime_issue_body="\$\(jq -r '\.body \/\/ ""'/);
  assert.match(workflow, /Newest trusted Core staging runtime receipt is not PASS for the selected reset lineage/);
  assert.match(workflow, /gsub\("\\\\\\\\n"; "\\n"\)/);
  assert.doesNotMatch(workflow, /runtime_terminal_body=.*gsub\("\\\\n"; "\\n"\)/);
  assert.match(workflow, /Staging reset lineage drifted before production mutation/);
  assert.match(workflow, /Staging runtime evidence drifted before production mutation/);
  assert.match(workflow, /selected_runtime_pre_mutation/);
  assert.match(workflow, /Selected staging runtime run was rerun or lost successful first-attempt authority before production mutation/);
  assert.match(workflow, /runtime_terminal_pre_mutation/);
  assert.match(workflow, /Selected staging runtime terminal receipt was superseded before production mutation/);
});

test("lineage selectors invalidate reruns by effective attempt time", () => {
  const workflow = fs.readFileSync(workflowPath, "utf8");
  const runtime = fs.readFileSync(".github/workflows/open-studio-core-staging-deploy.yml", "utf8");
  const sha = "a".repeat(40);
  const resetSelector = '[.[]?.workflow_runs[]? | select(.head_sha == $sha and .event == "issues" and .actor.login == "vmtct" and ((.display_title // "") | startswith("PRE_GA staging reset #")) and ((.display_title // "") | endswith(" @ " + $sha)))] | sort_by(.updated_at // .run_started_at // .created_at // "") | last | .id // empty';
  const runtimeSelector = '[.[]?.workflow_runs[]? | select(.head_sha == $sha and .event == "issues" and .actor.login == "vmtct" and ((.display_title // "") | startswith("Open Studio Core staging deploy #")) and ((.display_title // "") | endswith(" @ " + $sha)) and ((.updated_at // .run_started_at // .created_at // "") > $reset))] | sort_by(.updated_at // .run_started_at // .created_at // "") | last | .id // empty';
  const priorRuntimeSelector = '[.[]?.workflow_runs[]? | select(.id != $current and .head_sha == $sha and .event == "issues" and .actor.login == "vmtct" and ((.display_title // "") | startswith("Open Studio Core staging deploy #")) and ((.display_title // "") | endswith(" @ " + $sha)) and ((.updated_at // .run_started_at // .created_at // "") > $reset))] | length';
  assert.ok(workflow.includes(resetSelector));
  assert.ok(workflow.includes(runtimeSelector));
  assert.ok(runtime.includes(resetSelector));
  assert.ok(runtime.includes(priorRuntimeSelector));
  assert.match(runtime, /Selected STAGING_RESET_RUN_ID is superseded by a newer exact-SHA reset attempt/);

  const resetPages = [{ workflow_runs: [
    { id: 100, head_sha: sha, event: "issues", actor: { login: "vmtct" }, display_title: `PRE_GA staging reset #10 @ ${sha}`, created_at: "2026-09-10T01:00:00Z", updated_at: "2026-09-10T05:00:00Z", run_attempt: 2 },
    { id: 200, head_sha: sha, event: "issues", actor: { login: "vmtct" }, display_title: `PRE_GA staging reset #20 @ ${sha}`, created_at: "2026-09-10T02:00:00Z", updated_at: "2026-09-10T02:10:00Z", run_attempt: 1 },
  ] }];
  const effectiveTime = (run) => run.updated_at ?? run.run_started_at ?? run.created_at ?? "";
  const allRuns = (pages) => pages.flatMap((page) => page.workflow_runs ?? []);
  const canonicalReset = (run) => run.head_sha === sha && run.event === "issues" && run.actor?.login === "vmtct" && run.display_title?.startsWith("PRE_GA staging reset #") && run.display_title?.endsWith(` @ ${sha}`);
  const canonicalRuntime = (run) => run.head_sha === sha && run.event === "issues" && run.actor?.login === "vmtct" && run.display_title?.startsWith("Open Studio Core staging deploy #") && run.display_title?.endsWith(` @ ${sha}`);
  const latestRunId = (pages, after = null, predicate = canonicalReset) => allRuns(pages)
    .filter((run) => predicate(run) && (!after || effectiveTime(run) > after))
    .sort((a, b) => effectiveTime(a).localeCompare(effectiveTime(b)))
    .at(-1)?.id;
  resetPages[0].workflow_runs.push({ id: 250, head_sha: sha, event: "issues", actor: { login: "vmtct" }, display_title: `Some unrelated issue @ ${sha}`, created_at: "2026-09-10T06:00:00Z", updated_at: "2026-09-10T06:01:00Z", conclusion: "skipped" });
  assert.equal(latestRunId(resetPages), 100, "canonical rerun must supersede newer-created canonical reset while unrelated skipped run is ignored");

  const resetAt = "2026-09-10T02:10:00Z";
  const runtimePages = [{ workflow_runs: [
    { id: 300, head_sha: sha, event: "issues", actor: { login: "vmtct" }, display_title: `Open Studio Core staging deploy #30 @ ${sha}`, created_at: "2026-09-10T01:30:00Z", updated_at: "2026-09-10T05:30:00Z", run_attempt: 2 },
    { id: 400, head_sha: sha, event: "issues", actor: { login: "vmtct" }, display_title: `Open Studio Core staging deploy #40 @ ${sha}`, created_at: "2026-09-10T03:00:00Z", updated_at: "2026-09-10T03:10:00Z", run_attempt: 1 },
  ] }];
  runtimePages[0].workflow_runs.push({ id: 450, head_sha: sha, event: "issues", actor: { login: "vmtct" }, display_title: `Unrelated runtime issue @ ${sha}`, created_at: "2026-09-10T07:00:00Z", updated_at: "2026-09-10T07:01:00Z", conclusion: "skipped" });
  assert.equal(latestRunId(runtimePages, resetAt, canonicalRuntime), 300, "canonical rerun of an older runtime must invalidate later lineage while unrelated skipped run is ignored");
  const priorCount = allRuns(runtimePages).filter((run) => run.id !== 500 && canonicalRuntime(run) && effectiveTime(run) > resetAt).length;
  assert.equal(priorCount, 2, "Open Studio must see rerun attempts by effective attempt time, not creation time");
  const selectedRuntimeAfterRerun = { ...runtimePages[0].workflow_runs[1], run_attempt: 2, status: "completed", conclusion: "failure" };
  const stillAuthoritative = selectedRuntimeAfterRerun.run_attempt === 1 && selectedRuntimeAfterRerun.status === "completed" && selectedRuntimeAfterRerun.conclusion === "success";
  assert.equal(stillAuthoritative, false, "same run ID rerun must lose first-attempt production authority");
});

test("reset workflows generate Cloudflare types before typecheck on clean runners", () => {
  for (const path of [stagingWorkflowPath, workflowPath]) {
    const workflow = fs.readFileSync(path, "utf8");
    const ciAt = workflow.indexOf("npm ci");
    const typesAt = workflow.indexOf("npm run types");
    const typecheckAt = workflow.indexOf("npm run typecheck");
    assert.ok(ciAt >= 0 && typesAt > ciAt && typecheckAt > typesAt, `${path} must generate Cloudflare types before typecheck`);
  }
});

test("production issue workflows serialize only eligible jobs", () => {
  const issueWorkflowPaths = [
    ".github/workflows/a-d-core-production-release.yml",
    migration0078WorkflowPath,
    migration0060WorkflowPath,
    coreProductionReleaseWorkflowPath,
    ".github/workflows/pre-ga-production-local-auth-verification.yml",
    workflowPath,
    ".github/workflows/prod-pinoria-wish-schema-0046-0049.yml",
    ".github/workflows/prod-syllabus-26c-reconciliation-v2.yml",
    ".github/workflows/prod-syllabus-26c-reconciliation.yml",
    ".github/workflows/prod-syllabus-26c-session-linkage-reconciliation.yml",
    ".github/workflows/prod-syllabus-delivery-window-schema.yml",
    ".github/workflows/prod-toppi-enrollment-schema-0044.yml",
    week36ReconciliationWorkflowPath,
    ".github/workflows/prod-workforce-schema-0046-0059.yml",
    productionSecretBootstrapWorkflowPath,
    ".github/workflows/wfm-onb-core-production-candidate-release.yml",
  ];
  for (const path of issueWorkflowPaths) {
    const workflow = fs.readFileSync(path, "utf8");
    assert.doesNotMatch(workflow, /^concurrency:\n  group: pino-core-production/m, `${path} must not acquire the shared lock before job eligibility`);
    assert.match(workflow, /^  [A-Za-z0-9_-]+:\n    concurrency:\n      group: pino-core-production\n      cancel-in-progress: false/m, `${path} must serialize its eligible mutation job`);
    assert.doesNotMatch(workflow, /pino-core-production-d1-migrations|pino-core-pre-ga-production-reset|prod-week36-off-reconciliation/);
  }
});

test("staging rehearsal uses the same reset primitive against only canonical staging D1", () => {
  const workflow = fs.readFileSync(stagingWorkflowPath, "utf8");
  assert.match(workflow, /\[GPT\] PRE_GA staging reset rehearsal/);
  assert.match(workflow, /TARGET_ENVIRONMENT must be exactly staging/);
  assert.match(workflow, /pino-core-staging/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_WRITE_TOKEN/);
  assert.match(workflow, /verify-config staging/);
  assert.match(workflow, /pre-ga-reset\.ts wipe staging/);
  assert.match(workflow, /pre-ga-reset\.ts bootstrap-center staging/);
  assert.match(workflow, /--env staging --remote/);
  assert.match(workflow, /time_travel\/bookmark/);
  assert.match(workflow, /time_travel\/restore/);
  assert.match(workflow, /PRE_GA_STAGING_RESET: \*\*RECOVERY_ARMED\*\*/);
  assert.match(workflow, /Recovery identity persisted before destructive mutation/);
  assert.match(workflow, /PRE_GA staging reset #\{0\} @ \{1\}/);
  assert.match(workflow, /IGNORED PRE_GA staging issue #\{0\} @ \{1\}/);
  assert.match(workflow, /Production is explicitly \*\*LIVE_DURABLE\*\*/);
  assert.ok((workflow.match(/verify_resettable_lifecycle/g) ?? []).length >= 3);
  const stagingWipeAt = workflow.indexOf('pre-ga-reset.ts wipe staging');
  const stagingAttemptedAt = workflow.indexOf('echo "mutation_attempted=true"');
  assert.ok(workflow.lastIndexOf('verify_resettable_lifecycle') < stagingWipeAt && stagingAttemptedAt > stagingWipeAt);
  assert.match(workflow, /id: mutate/);
  assert.match(workflow, /mutation_attempted=false/);
  assert.match(workflow, /mutation_attempted=true/);
  assert.match(workflow, /reset_completed=true/);
  assert.match(workflow, /if: always\(\) && steps\.mutate\.outputs\.mutation_attempted == 'true'.*steps\.mutate\.outputs\.reset_completed != 'true'/);
  assert.match(workflow, /if: always\(\) && steps\.pass\.outcome != 'success'/);
  assert.match(workflow, /Recover staging reset on interruption or failure/);
  assert.match(workflow, /Do not continue runtime promotion unless this run has a terminal PASS/);
  assert.doesNotMatch(workflow, /pino-core-prod/);
  assert.doesNotMatch(workflow, /--env production --remote/);
});

test("workflow snapshots before mutation and restores the exact bookmark on failure", () => {
  const workflow = fs.readFileSync(workflowPath, "utf8");
  const snapshotAt = workflow.indexOf("time_travel/bookmark");
  const wipeAt = workflow.indexOf("pre-ga-reset.ts wipe production");
  assert.ok(snapshotAt > 0 && wipeAt > snapshotAt);
  assert.match(workflow, /time_travel\/restore/);
  assert.match(workflow, /SNAPSHOT_BOOKMARK/);
  assert.match(workflow, /Time Travel rollback/);
  assert.match(workflow, /PRE_GA_PRODUCTION_RESET: \*\*RECOVERY_ARMED\*\*/);
  assert.match(workflow, /Workflow run: \${GITHUB_RUN_ID}/);
  assert.match(workflow, /Mutation attempted:/);
  assert.match(workflow, /PRE_GA production reset #\{0\} @ \{1\}/);
  assert.match(workflow, /IGNORED PRE_GA production reset issue #\{0\} @ \{1\}/);
  assert.match(workflow, /id: arm/);
  assert.match(workflow, /mutation_authorized=true/);
  assert.match(workflow, /id: mutate/);
  assert.match(workflow, /timeout-minutes: 25/);
  assert.match(workflow, /steps\.arm\.outputs\.mutation_authorized/);
  assert.match(workflow, /reset_completed=true/);
  assert.match(workflow, /Recover production reset on interruption or failure/);
  assert.match(workflow, /if: always\(\) && steps\.mutate\.outputs\.mutation_attempted == 'true'.*steps\.mutate\.outputs\.reset_completed != 'true'/);
  assert.doesNotMatch(workflow, /if: always\(\) && steps\.arm\.outputs\.mutation_authorized == 'true'.*steps\.mutate\.outputs\.reset_completed != 'true'/);
  assert.match(workflow, /Report production reset HOLD/);
  assert.match(workflow, /steps\.pass\.outcome != 'success'/);
  const armAt = workflow.indexOf('id: arm');
  const mutateAt = workflow.indexOf('id: mutate', armAt + 1);
  const recoveryArmedAt = workflow.indexOf('PRE_GA_PRODUCTION_RESET: **RECOVERY_ARMED**', armAt);
  const armedAt = workflow.indexOf('mutation_authorized=true', armAt);
  const wipeAt2 = workflow.indexOf('pre-ga-reset.ts wipe production', mutateAt);
  const custodyPreflightAt = workflow.indexOf('Production reset custody preflight failed:', armAt);
  const attemptedAt = workflow.indexOf('echo "mutation_attempted=true"', mutateAt);
  const durableCheckAt = workflow.indexOf('Production is explicitly **LIVE_DURABLE**', mutateAt);
  assert.ok(armAt >= 0 && custodyPreflightAt > armAt && recoveryArmedAt > custodyPreflightAt && armedAt > recoveryArmedAt && mutateAt > armedAt && durableCheckAt > mutateAt && wipeAt2 > durableCheckAt && attemptedAt > wipeAt2);
  const armBlock = workflow.slice(armAt, mutateAt);
  assert.match(armBlock, /PINO_PRODUCTION_SOURCE_STAFF_PASSWORD_PEPPER/);
  assert.match(armBlock, /PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL/);
  assert.match(armBlock, /PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_PASSWORD/);
  assert.doesNotMatch(workflow, /trap 'code=\$\?; on_error/);
});

test("workflow rebuilds through exact 0080 and stops before secrets/runtime consumers", () => {
  const workflow = fs.readFileSync(workflowPath, "utf8");
  assert.match(workflow, /d1 migrations apply/);
  assert.match(workflow, /postflight-ledger/);
  assert.match(workflow, /PRAGMA foreign_key_check/);
  assert.match(workflow, /bootstrap-center production/);
  assert.match(workflow, /center_key == "can-tho"/);
  assert.match(workflow, /exact canonical 0001\.\.0080/);
  assert.doesNotMatch(workflow, /secret put/);
  assert.doesNotMatch(workflow, /versions deploy/);
  assert.doesNotMatch(workflow, /wrangler deploy/);
  assert.match(workflow, /canonicalized Founder local-auth custody/);
  assert.match(workflow, /did not deploy production runtime secret versions, deploy Core\/Team\/Web, or seed Staff/);
});

test("Time Travel restore uses the documented bookmark query parameter", () => {
  const workflow = fs.readFileSync(workflowPath, "utf8");
  assert.match(workflow, /time_travel\/restore\?bookmark=\$\{restore_bookmark\}/);
  assert.match(workflow, /\$bookmark \| @uri/);
  const restoreLine = workflow.split("\n").find((line) => line.includes("time_travel/restore?bookmark="));
  assert.ok(restoreLine);
  assert.doesNotMatch(restoreLine, /--data|restore_payload/);
});


test("independent watchdog can recover a hard-killed reset from the durable pre-mutation receipt", () => {
  const production = fs.readFileSync(workflowPath, "utf8");
  const staging = fs.readFileSync(stagingWorkflowPath, "utf8");
  const watchdog = fs.readFileSync(preGaRecoveryWatchdogPath, "utf8");
  for (const [flow, prefix, wipe] of [[production, "PRE_GA_PRODUCTION_RESET", "pre-ga-reset.ts wipe production"], [staging, "PRE_GA_STAGING_RESET", "pre-ga-reset.ts wipe staging"]]) {
    const armed = flow.indexOf(`${prefix}: **RECOVERY_ARMED**`);
    const destructive = flow.indexOf(wipe);
    const armedEnd = flow.indexOf("          EOF", armed);
    const armedBlock = flow.slice(armed, armedEnd);
    assert.ok(armed > 0 && armedEnd > armed && destructive > armedEnd, `${prefix} recovery receipt must predate destructive mutation`);
    assert.match(armedBlock, /Workflow run: \${GITHUB_RUN_ID}/, `${prefix} recovery receipt must bind workflow run`);
    assert.match(armedBlock, /Workflow attempt: \${GITHUB_RUN_ATTEMPT}/, `${prefix} recovery receipt must bind workflow attempt`);
  }
  assert.match(watchdog, /workflow_run:/);
  assert.match(watchdog, /PRE_GA Production Reset/);
  assert.match(watchdog, /PRE_GA Staging Reset Rehearsal/);
  assert.match(watchdog, /github\.event\.workflow_run\.path/);
  assert.match(watchdog, /workflow_file="\$\{workflow_path%@\*\}"/);
  assert.match(watchdog, /case "\$workflow_file" in/);
  assert.match(watchdog, /startsWith\(github\.event\.workflow_run\.path, '\.github\/workflows\/pre-ga-staging-reset-rehearsal\.yml@'\)/);
  const refQualifiedRecoveryPaths = [
    ['.github/workflows/pre-ga-production-reset.yml@refs/heads/main', '.github/workflows/pre-ga-production-reset.yml'],
    ['.github/workflows/pre-ga-staging-reset-rehearsal.yml@refs/heads/main', '.github/workflows/pre-ga-staging-reset-rehearsal.yml'],
    ['.github/workflows/pre-ga-production-local-auth-verification.yml@refs/heads/main', '.github/workflows/pre-ga-production-local-auth-verification.yml'],
  ];
  for (const [qualified, bare] of refQualifiedRecoveryPaths) {
    assert.equal(qualified.replace(/@[^@]*$/, ''), bare);
    assert.ok(watchdog.includes(`'${bare}')`));
  }
  assert.match(watchdog, /if \[ "\$workflow_file" = '\.github\/workflows\/pre-ga-production-local-auth-verification\.yml' \]; then/);
  assert.equal((watchdog.match(/\$workflow_path/g) ?? []).length, 1);
  assert.doesNotMatch(watchdog, /github\.event\.workflow_run\.name/);
  assert.match(watchdog, /\.github\/workflows\/pre-ga-production-reset\.yml/);
  assert.match(watchdog, /\.github\/workflows\/pre-ga-staging-reset-rehearsal\.yml/);
  assert.match(watchdog, /\.github\/workflows\/pre-ga-production-local-auth-verification\.yml/);
  assert.match(watchdog, /Unsupported PRE_GA recovery workflow path/);
  assert.doesNotMatch(watchdog, /\*\) exit 0/);
  assert.match(watchdog, /time_travel\/restore\?bookmark=/);
  assert.match(watchdog, /Recovery ownership is the durable run-owned marker, not workflow recency/);
  assert.match(watchdog, /A newer run cannot supersede an unresolved mutation it does not own/);
  assert.match(watchdog, /WATCHDOG_RECOVERED/);
  assert.match(watchdog, /WATCHDOG_HOLD/);
  assert.match(watchdog, /Compensating rollback is safety authority/);
  assert.doesNotMatch(watchdog, /Recovery refused because PRE_GA_RESETTABLE lifecycle authority is no longer live/);
});


test("live issue authority hashing preserves exact trailing-newline bytes", () => {
  const helper = fs.readFileSync("scripts/assert-live-issue-authority.sh", "utf8");
  assert.match(helper, /actual_hash="\$\(jq -j '\.body \/\/ ""' <<<"\$issue_json" \| sha256sum \| cut -d' ' -f1\)"/);
  assert.doesNotMatch(helper, /body="\$\(jq -r/);
  const exact = "CORE_SHA: abc\nCONFIRM: TEST\n";
  const trimmed = exact.replace(/\n+$/, "");
  const digest = (value) => crypto.createHash("sha256").update(value, "utf8").digest("hex");
  assert.notEqual(digest(exact), digest(trimmed));
});

test("production reset carries current Team staging authority through the production lineage", () => {
  const workflow = fs.readFileSync(workflowPath, "utf8");
  assert.match(workflow, /Team staging SHA:/);
  assert.match(workflow, /Team staging run:/);
  assert.match(workflow, /team_staging_sha=/);
  assert.match(workflow, /team_staging_run_id=/);
  assert.ok((workflow.match(/assert-team-staging-authority\.sh/g) ?? []).length >= 3);
  const helperCheckout = workflow.indexOf('Check out workflow authority helpers');
  const firstAuthorityCall = workflow.indexOf('bash scripts/assert-team-staging-authority.sh');
  const exactCheckout = workflow.indexOf('Check out exact approved main SHA');
  assert.ok(helperCheckout > 0 && firstAuthorityCall > helperCheckout && exactCheckout > firstAuthorityCall, 'Team authority helper must exist before the pre-checkout gate executes it');
  const gateCheck = workflow.indexOf('Team staging authority embedded in Core runtime evidence is stale or superseded');
  const recoveryArmed = workflow.indexOf('PRE_GA_PRODUCTION_RESET: **RECOVERY_ARMED**');
  const passCheck = workflow.lastIndexOf('assert-team-staging-authority.sh');
  const passReceipt = workflow.lastIndexOf('PRE_GA_PRODUCTION_RESET: **PASS**');
  assert.ok(gateCheck > 0 && recoveryArmed > gateCheck && passCheck > recoveryArmed && passReceipt > passCheck);
});
