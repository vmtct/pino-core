import assert from "node:assert/strict";
import test from "node:test";
import { readFile, readdir } from "node:fs/promises";

const workflowPath = ".github/workflows/staging-runtime-secret-bootstrap.yml";

async function source() {
  return readFile(workflowPath, "utf8");
}

test("staging runtime secret bootstrap is exact-main and explicit-confirm gated", async () => {
  const text = await source();
  assert.match(text, /CORE_SHA/);
  assert.match(text, /SET_STAGING_RUNTIME_SECRETS/);
  assert.match(text, /git\/ref\/heads\/main/);
  assert.match(text, /actions\/workflows\/ci\.yml\/runs/);
  assert.match(text, /merge_commit_sha/);
});

test("staging runtime secret bootstrap requires an explicit unique allowlisted target subset", async () => {
  const text = await source();
  assert.match(text, /SECRET:/);
  assert.match(text, /Every SECRET line must contain exactly one uppercase allowlisted name/);
  assert.match(text, /SECRET lines must be unique/);
  assert.match(text, /Unsupported staging runtime secret target/);
  assert.match(text, /target_pii/);
  assert.match(text, /target_hmac/);
  assert.match(text, /target_center/);
  for (const name of ["STAFF_REGISTRATION_PII_KEY", "PRACTICE_PUBLICATION_HMAC_KEY_V1", "CENTER_NETWORK_AGENT_TOKEN"]) {
    assert.match(text, new RegExp(name));
  }
  assert.match(text, /versions secret bulk "\$file" --env staging/);
  assert.match(text, /openssl rand -hex 32/);
  assert.doesNotMatch(text, /versions secret (?:put|bulk).*--env production/);
});

test("unrequested staging secrets are neither required nor mutated", async () => {
  const text = await source();
  assert.match(text, /steps\.gate\.outputs\.target_pii/);
  assert.match(text, /steps\.gate\.outputs\.target_hmac/);
  assert.match(text, /steps\.gate\.outputs\.target_center/);
  assert.match(text, /NOT_REQUESTED/);
  assert.match(text, /Unrequested secret bindings were neither required nor mutated/);
});

test("create-if-absent state is read from the latest uploaded version for retry safety", async () => {
  const text = await source();
  assert.match(text, /versions list --env staging --json/);
  assert.match(text, /versions view "\$latest_version" --env staging --json/);
  assert.match(text, /\.resources\.bindings/);
  assert.match(text, /latest_version_before/);
  assert.match(text, /latest_version_after/);
  assert.doesNotMatch(text, /workers\/scripts\/\$\{CORE_STAGING_WORKER\}\/settings/);
});

test("Center token comes from the governed consumer source secret", async () => {
  const text = await source();
  assert.match(text, /secrets\.PINO_STAGING_CENTER_NETWORK_AGENT_TOKEN/);
  assert.match(text, /CENTER_AGENT_SOURCE/);
  assert.match(text, /source secret is required for a missing requested Center token/);
  assert.match(text, /Center agent source secret unavailable/);
  assert.match(text, /CENTER_NETWORK_AGENT_TOKEN:\$v/);
  assert.doesNotMatch(text, /add_generated CENTER_NETWORK_AGENT_TOKEN/);
});

test("bootstrap proves staging deployment and ingress perimeter remain unchanged", async () => {
  const text = await source();
  assert.match(text, /before_version/);
  assert.match(text, /after_version/);
  assert.match(text, /Staging deployment changed during secret bootstrap/);
  assert.match(text, /workers\.dev or previews are enabled/);
  assert.match(text, /unexpectedly owns a custom domain/);
});

test("runbook records non-leaking Center-agent handoff and no implicit rotation", async () => {
  const text = await readFile("docs/staging-integration-runbook.md", "utf8");
  assert.match(text, /PINO_STAGING_CENTER_NETWORK_AGENT_TOKEN/);
  assert.match(text, /PINO_CENTER_NETWORK_AGENT_TOKEN/);
  assert.match(text, /CENTER_NETWORK_AGENT_CENTER_KEY/);
  assert.match(text, /must not be rotated/);
  assert.match(text, /protected local environment store/);
  assert.match(text, /GitHub Actions source secret `PINO_STAGING_CENTER_NETWORK_AGENT_TOKEN`/);
  assert.match(text, /through stdin without printing it/);
  assert.match(text, /Requests that target only unrelated allowlisted secrets do not require Center-agent custody/);
});

test("PAP-2273 one-shot and repo-native Staging Worker mutators use scoped shared locks", async () => {
  const workflowDir = ".github/workflows";
  const names = (await readdir(workflowDir)).filter((name) => name.endsWith(".yml"));
  const mutatorPattern = /(?:npm run deploy:staging|(?:npx\s+)?wrangler\s+deploy[^\n]*--env\s+staging|(?:npx\s+)?wrangler\s+versions\s+(?:deploy|secret\s+(?:put|bulk|delete))[^\n]*--env\s+staging)/;
  const targetTitles = new Map([
    ["open-studio-core-staging-deploy.yml", "[GPT] Open Studio Core staging deploy"],
    ["pinoria-wish-release-phase-staging-evidence.yml", "[GPT] Pinoria Wish 0058 staging evidence"],
    ["staging-founder-auth-recovery.yml", "[GPT] Staging Founder auth recovery"],
    ["staging-founder-auth-secret-bootstrap.yml", "[GPT] Staging Founder auth secret bootstrap"],
    ["staging-runtime-secret-bootstrap.yml", "[GPT] Staging runtime secret bootstrap"],
    ["staging-staff-password-secret-bootstrap.yml", "[GPT] Staging staff password secret bootstrap"],
    ["staging-staff-pin-secret-bootstrap.yml", "[GPT] Staging staff PIN secret bootstrap"],
    ["staging-reset-reseed.yml", null],
    ["workforce-onboarding-staging-verify.yml", "[GPT] Workforce onboarding staging verify"],
    ["candidate-staging-deploy.yml", null],
    ["pap719-core-staging-one-shot.yml", null],
    ["pap901-staging-core-once.yml", null],
  ]);
  const mutators = [];
  for (const name of names) {
    const path = `${workflowDir}/${name}`;
    const text = await readFile(path, "utf8");
    if (!mutatorPattern.test(text)) continue;
    mutators.push(name);
    const title = targetTitles.get(name);
    if (name === "candidate-staging-deploy.yml") {
      assert.match(text, /workflow_run:/);
      assert.match(text, /workflows: \["CI"\]/);
      assert.match(text, /branches: \[main\]/);
      assert.match(text, /github\.event\.workflow_run\.conclusion == 'success'/);
      assert.match(text, /github\.event\.workflow_run\.event == 'push'/);
      assert.match(text, /group: pino-core-staging-worker-mutation/);
      assert.match(text, /cancel-in-progress: false/);
      continue;
    }
    if (name === "candidate-staging-migration-rehearsal.yml") {
      assert.match(text, /workflow_dispatch:/);
      assert.match(text, /cancel-in-progress: false/);
      continue;
    }
    if (name === "pap719-core-staging-one-shot.yml") {
      assert.match(text, /workflow_dispatch:/);
      assert.match(text, /approved_sha:/);
      assert.match(text, /expected_previous_version:/);
      assert.match(text, /group: pino-core-staging-worker-mutation/);
      assert.match(text, /cancel-in-progress: false/);
      assert.match(text, /530bb95a68897fcf0098faa3bb9d710fe8dc44f2/);
      assert.match(text, /40142905983/);
      assert.match(text, /CAS mismatch/);
      assert.match(text, /wrangler rollback/);
      assert.match(text, /PRAGMA foreign_key_check/);
      continue;
    }
    if (name === "pap901-staging-core-once.yml") {
      assert.match(text, /workflow_dispatch:/);
      assert.match(text, /approved_sha:/);
      assert.match(text, /expected_previous_version:/);
      assert.match(text, /github\.actor == 'vmtct'/);
      assert.match(text, /github\.ref == 'refs\/heads\/main'/);
      assert.match(text, /group: pino-core-staging-d1-mutation/);
      assert.match(text, /group: pino-core-staging-worker-mutation/);
      assert.match(text, /cancel-in-progress: false/);
      assert.match(text, /test "\$\(git rev-parse HEAD\)" = "\$APPROVED_SHA"/);
      assert.match(text, /test "\$\(active\)" = "\$PREVIOUS_VERSION"/);
      assert.match(text, /wrangler rollback/);
      assert.match(text, /PRAGMA foreign_key_check/);
      assert.match(text, /0140_global_terms_center_shift_plans.sql/);
      continue;
    }
    if (name === "staging-reset-reseed.yml") {
      assert.match(text, /workflow_dispatch:/);
      assert.match(text, /confirm_reset:[\s\S]*RESET_STAGING_ONLY/);
      assert.match(text, /github\.actor == 'vmtct'/);
      assert.match(text, /group: pino-core-staging-worker-mutation/);
      const expectedResetGroup = "group: ${{ github.event_name == 'workflow_dispatch' && github.actor == 'vmtct' && inputs.confirm_reset == 'RESET_STAGING_ONLY' && 'pino-core-staging-d1-mutation' || format('{0}-{1}', github.workflow, github.run_id) }}";
      assert.ok(text.includes(expectedResetGroup), "PAP-2273 exact Founder reset dispatch must be the only run joining the D1 lock");
      assert.match(text, /cancel-in-progress: false/);
      continue;
    }
    assert.ok(title, `${name} must have a declared issue request title`);
    const lock = name === "workforce-onboarding-staging-verify.yml" ? "pino-core-staging-d1-mutation" : "pino-core-staging-worker-mutation";
    const expectedGroup = `group: \${{ github.event.issue.title == '${title}' && github.event.issue.user.login == 'vmtct' && '${lock}' || format('{0}-{1}', github.workflow, github.run_id) }}`;
    assert.ok(text.includes(expectedGroup), `${name} must use the shared lock only for its own issue and a run-unique group for irrelevant fan-out`);
    assert.match(text, /cancel-in-progress: false/);
  }
  assert.deepEqual(mutators.sort(), [...targetTitles.keys()].sort());
});

test("runtime secret mutation revalidates exact main and exact version chain", async () => {
  const text = await source();
  assert.match(text, /Core main drifted before staging runtime secret mutation/);
  assert.match(text, /Staging latest version drifted before runtime secret mutation/);
  assert.match(text, /Staging latest version drifted during runtime secret materialization/);
  assert.match(text, /Staging latest version drifted after scoped runtime secret materialization/);
  assert.match(text, /Core main drifted during scoped staging runtime secret bootstrap/);
});

test("workforce staging revalidates exact main at every write-capable environment boundary", async () => {
  const text = await readFile(".github/workflows/workforce-onboarding-staging-verify.yml", "utf8");
  const guards = [
    "Core main drifted before staging migration mutation",
    "Core main drifted before staging Worker version upload",
    "Core main drifted before staging Worker promotion",
    "Core main drifted after staging Worker promotion",
    "Core main drifted before staging workforce onboarding probe",
    "Core main drifted before staging TOS Access reconcile",
    "Core main drifted before staging Team workforce E2E",
    "Core main drifted before staging workforce PASS",
  ];
  for (const guard of guards) assert.match(text, new RegExp(guard));
  assert.ok(text.indexOf(guards[0]) < text.indexOf("npx wrangler d1 migrations apply pino-core-staging"));
  assert.ok(text.indexOf(guards[1]) < text.indexOf("npx wrangler versions upload"));
  assert.ok(text.indexOf(guards[2]) < text.indexOf('npx wrangler versions deploy "${version_id}@100%"'));
  assert.ok(text.indexOf("Exact staging version is not active at 100%") < text.indexOf(guards[3]));
  assert.ok(text.indexOf(guards[4]) < text.indexOf("ops/vitest.workforce-onboarding-staging.config.ts"));
  assert.ok(text.indexOf(guards[5]) < text.indexOf("ops/vitest.workforce-tos-staging-access.config.ts"));
  assert.ok(text.indexOf(guards[6]) < text.indexOf("/api/staff-auth/login"));
  assert.ok(text.indexOf(guards[7]) < text.indexOf("WORKFORCE_ONBOARDING_STAGING_VERIFY: PASS"));
});

test("Founder bootstrap uses governed recoverable custody instead of discarded random password", async () => {
  const text = await readFile(".github/workflows/staging-founder-auth-secret-bootstrap.yml", "utf8");
  assert.match(text, /secrets\.STAGING_FOUNDER_RECOVERY_PASSWORD/);
  assert.match(text, /STAGING_FOUNDER_RECOVERY_PASSWORD custody secret unavailable or invalid/);
  assert.doesNotMatch(text, /Pino-Staging-\$\(openssl rand/);
  assert.doesNotMatch(text, /versions secret .*--env production/);
});

test("Founder bootstrap handles clean PRE_GA state as secret-only custody materialization", async () => {
  const text = await readFile(".github/workflows/staging-founder-auth-secret-bootstrap.yml", "utf8");
  assert.match(text, /state=clean/);
  assert.match(text, /bootstrap password must not be rotated\. Use the governed Founder recovery operator instead/);
  assert.match(text, /FOUNDER_EMAIL_CUSTODY_REF/);
  assert.match(text, /PINO_STAGING_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL/);
  assert.match(text, /PINO_BOOTSTRAP_FOUNDER_EMAIL:\$email,PINO_BOOTSTRAP_FOUNDER_PASSWORD:\$password/);
  assert.match(text, /versions secret bulk "\$file" --env staging/);
  assert.match(text, /latest_version_before/);
  assert.match(text, /Staging latest version drifted before Founder bootstrap secret materialization/);
  assert.match(text, /Founder bootstrap D1 state changed during secret-only materialization/);
  assert.match(text, /REPLACED_FROM_EXTERNAL_CUSTODY/);
  assert.doesNotMatch(text, /wrangler versions deploy/);
  assert.match(text, /REPLACED_FROM_EXPLICIT_EXTERNAL_SOURCE/);
  assert.doesNotMatch(text, /latest_details=.*PINO_BOOTSTRAP_FOUNDER_EMAIL/);
});

test("Founder recovery operator is exact-main, staging-only, one-shot, and proves Team login before cleanup", async () => {
  const text = await readFile(".github/workflows/staging-founder-auth-recovery.yml", "utf8");
  assert.match(text, /RESET_STAGING_FOUNDER_PASSWORD/);
  assert.match(text, /RECOVERY_REF/);
  assert.match(text, /git\/ref\/heads\/main/);
  assert.match(text, /actions\/workflows\/ci\.yml\/runs/);
  assert.match(text, /PINO_FOUNDER_RECOVERY_PASSWORD/);
  assert.match(text, /PINO_FOUNDER_RECOVERY_REF/);
  assert.match(text, /TEAM_STAGING_URL.*pino-team-os-staging/);
  assert.match(text, /ACCESS_FOUNDER_PASSWORD_RECOVERED/);
  assert.match(text, /Prove governed recovery credential already canonical/);
  assert.match(text, /already_canonical=true/);
  assert.match(text, /Reconcile already-canonical serving version recovery bindings/);
  assert.match(text, /Core main drifted during already-canonical recovery reconciliation/);
  assert.match(text, /Already-canonical serving version has partial recovery-binding drift/);
  assert.match(text, /Staging latest version drifted from active stale-recovery base/);
  assert.match(text, /founder-recovery-stale-clean-/);
  assert.match(text, /Remove stale one-shot Founder recovery password/);
  assert.match(text, /Remove stale one-shot Founder recovery ref/);
  assert.match(text, /Recovery bindings still present after already-canonical cleanup/);
  assert.match(text, /Core main drifted before already-canonical recovery cleanup promotion/);
  assert.match(text, /Already-canonical recovery cleanup version is not active at 100%/);
  assert.match(text, /echo "serving_changed=true"/);
  assert.match(text, /steps\.canonical_clean\.outputs\.clean_version/);
  assert.match(text, /Recovery mode: \${mode}/);
  assert.match(text, /credential already canonical; no credential\/D1 recovery mutation required/);
  assert.match(text, /versions secret delete PINO_FOUNDER_RECOVERY_PASSWORD/);
  assert.match(text, /versions secret delete PINO_FOUNDER_RECOVERY_REF/);
  assert.match(text, /versions view .*clean_version.*--env staging --json/);
  assert.match(text, /Recovery bindings still present after cleanup/);
  assert.match(text, /old_version/);
  assert.match(text, /Core main drifted after Founder recovery-required decision and before recovery mutation/);
  assert.ok(text.indexOf("Core main drifted after Founder recovery-required decision and before recovery mutation") < text.indexOf("WRANGLER_OUTPUT_FILE_PATH=\"$upload\" npx wrangler versions upload"));
  assert.ok(text.indexOf("already_canonical=false") < text.indexOf("Core main drifted after Founder recovery-required decision and before recovery mutation"));
  assert.match(text, /versions upload --env staging.*Founder recovery base/);
  assert.match(text, /Staging latest version drifted after exact reviewed recovery-base upload/);
  assert.match(text, /Staging latest version drifted before recovery cleanup/);
  assert.match(text, /Staging latest version drifted during recovery cleanup/);
  assert.match(text, /versions deploy.*--env staging/);
  assert.doesNotMatch(text, /--env production/);
});

test("Core staging deploy ALREADY_PRESENT binds the active clean Founder version and ignores superseded unpromoted latest uploads", async () => {
  const workflow = await readFile(".github/workflows/open-studio-core-staging-deploy.yml", "utf8");
  const start = workflow.indexOf("- name: Verify staging runtime perimeter");
  const end = workflow.indexOf("\n      - name: Upload and promote exact staging Core version", start);
  const preflight = workflow.slice(start, end);
  assert.match(preflight, /if \[ "\$\{\{ steps\.gate\.outputs\.center_state \}\}" = "CREATED" \]; then/);
  assert.match(preflight, /Latest staging version does not match Center-secret receipt chain/);
  assert.match(preflight, /receipt_version="\$\{\{ steps\.gate\.outputs\.founder_version \}\}"/);
  assert.match(preflight, /\[ -n "\$receipt_version" \] && \[ "\$old_version" = "\$receipt_version" \]/);
  assert.match(preflight, /Active staging version does not match Founder\/Center receipt chain/);
  assert.doesNotMatch(preflight, /\[ "\$latest_version" = "\$\{\{ steps\.gate\.outputs\.founder_version \}\}" \]/);
  assert.match(preflight, /receipt_details="\$\(npx wrangler versions view "\$receipt_version" --env staging --json\)"/);
  assert.match(preflight, /<<<"\$receipt_details"/);
  assert.match(preflight, /echo "receipt_version=\$receipt_version" >> "\$GITHUB_OUTPUT"/);
});

test("runbook defines retrievable Founder custody and bounded recovery proof", async () => {
  const text = await readFile("docs/staging-integration-runbook.md", "utf8");
  assert.match(text, /authorized external custody/);
  assert.match(text, /staging-founder-auth-recovery\.yml/);
  assert.match(text, /ALREADY_CANONICAL/);
  assert.match(text, /exactly one `ACCESS_FOUNDER_PASSWORD_RECOVERED` audit event/);
  assert.match(text, /removes the recovery bindings from the active serving version/);
  assert.match(text, /never the password/);
});


test("canonical post-reset runtime evidence bootstraps Founder from external custody and uses ephemeral synthetic Staff", async () => {
  const workflow = await readFile(".github/workflows/open-studio-core-staging-deploy.yml", "utf8");
  const onboarding = await readFile(".github/workflows/workforce-onboarding-staging-verify.yml", "utf8");
  const founderBootstrap = await readFile(".github/workflows/staging-founder-auth-secret-bootstrap.yml", "utf8");
  const runtimeBootstrap = await readFile(".github/workflows/staging-runtime-secret-bootstrap.yml", "utf8");
  const probe = await readFile("ops/workforce-onboarding-staging-probe.ts", "utf8");
  assert.match(founderBootstrap, /run-name: 'Staging Founder auth bootstrap #\$\{\{ github\.event\.issue\.number \}\} @ \$\{\{ github\.sha \}\}'/);
  assert.match(runtimeBootstrap, /run-name: 'Staging runtime secret bootstrap #\$\{\{ github\.event\.issue\.number \}\} @ \$\{\{ github\.sha \}\}'/);
  assert.match(founderBootstrap, /Workflow run: \${GITHUB_RUN_ID}/);
  assert.match(runtimeBootstrap, /Workflow run: \${GITHUB_RUN_ID}/);
  assert.match(workflow, /secrets\.PINO_STAGING_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL/);
  assert.match(workflow, /secrets\.STAGING_FOUNDER_RECOVERY_PASSWORD/);
  assert.match(workflow, /FOUNDER_BOOTSTRAP_ISSUE/);
  assert.match(workflow, /RUNTIME_SECRET_BOOTSTRAP_ISSUE/);
  assert.doesNotMatch(workflow, /STAGING_RESET_RUN_ID/);
  assert.match(workflow, /TEAM_STAGING_RUN_ID/);
  assert.match(workflow, /TEAM_STAGING_RUN_ID is not a trusted successful first-attempt Team staging deploy run/);
  assert.match(workflow, /repos\/vmtct\/pino-team-os\/actions\/runs\/\$\{team_staging_run_id\}/);
  assert.match(workflow, /TEAM_STAGING_RUN_ID deploy job did not complete successfully/);
  assert.match(workflow, /Workforce Team staging deploy #\(\[1-9\]\[0-9\]\*\) @ \${team_sha}/);
  assert.match(workflow, /WORKFORCE_TEAM_STAGING_DEPLOY: PASS/);
  assert.match(workflow, /Team staging PASS receipt does not bind the selected trusted run id/);
  assert.match(workflow, /Team staging PASS receipt is missing one exact active version id/);
  assert.match(workflow, /echo "team_expected_version=\$team_expected_version"/);
  assert.match(workflow, /Open Studio Core staging deploy #\{0\} @ \{1\}/);
  assert.match(workflow, /IGNORED Open Studio issue #\{0\} @ \{1\}/);
  assert.match(workflow, /Open Studio runtime evidence is one-shot and cannot be re-run/);
  assert.doesNotMatch(workflow, /pre-ga-staging-reset-rehearsal\.yml/);
  assert.doesNotMatch(workflow, /staging reset lineage/i);
  assert.doesNotMatch(workflow, /Founder bootstrap PASS must post-date STAGING_RESET_RUN_ID/);
  assert.doesNotMatch(workflow, /Runtime-secret PASS must post-date STAGING_RESET_RUN_ID/);
  assert.match(workflow, /github-actions\[bot\]/);
  assert.match(workflow, /actions\/runs\/\$\{founder_run_id\}/);
  assert.match(workflow, /actions\/runs\/\$\{runtime_run_id\}/);
  assert.match(workflow, /staging-founder-auth-secret-bootstrap\.yml/);
  assert.match(workflow, /staging-runtime-secret-bootstrap\.yml/);
  assert.match(workflow, /actor\.login == "vmtct" and \.triggering_actor\.login == "vmtct"/);
  assert.match(workflow, /display_title == \(\"Staging Founder auth bootstrap #\" \+ \$issue \+ \" @ \" \+ \$sha\)/);
  assert.match(workflow, /display_title == \(\"Staging runtime secret bootstrap #\" \+ \$issue \+ \" @ \" \+ \$sha\)/);
  assert.match(workflow, /gsub\("\\\\\\\\n"; "\\n"\)/);
  assert.doesNotMatch(workflow, /gsub\("\\\\n"; "\\n"\)/);
  assert.match(workflow, /gh api --paginate --slurp .*comments\?per_page=100/);
  assert.match(workflow, /\[\.\[\]\[\] \| select/);
  assert.match(workflow, /Newest trusted Founder bootstrap receipt is not PASS/);
  assert.match(workflow, /STAGING_FOUNDER_AUTH_RECOVERY: PASS/);
  assert.match(workflow, /staging-founder-auth-recovery\.yml/);
  assert.match(workflow, /founder_mode=\$founder_mode/);
  assert.match(workflow, /Canonical staging Founder is missing before recovery-mode runtime evidence/);
  assert.match(workflow, /Newest trusted runtime-secret bootstrap receipt is not PASS/);
  assert.match(workflow, /Runtime-secret PASS must be later than Founder bootstrap PASS/);
  assert.match(workflow, /staging-runtime-secrets-\$\{CORE_SHA:0:12\}-\$\{\{ steps\.gate\.outputs\.runtime_issue_number \}\}/);
  assert.match(workflow, /Active staging version does not match Founder\/Center receipt chain/);
  assert.match(workflow, /CLOUDFLARE_D1_STAGING_READ_TOKEN/);
  assert.match(workflow, /Staging Founder D1 read-only proof failed/);
  assert.match(workflow, /Staging Founder D1 state is not clean for bootstrap receipt/);
  assert.match(workflow, /Staging Founder D1 state does not contain exactly one canonical Founder for recovery receipt/);
  assert.match(workflow, /Core main drifted before staging runtime evidence preflight/);
  assert.match(workflow, /Staging latest version drifted before runtime upload/);
  assert.match(workflow, /Staging deployment drifted before runtime upload/);
  assert.match(workflow, /Staging deployment drifted before runtime promotion/);
  assert.match(workflow, /Core main drifted before staging runtime promotion/);
  assert.match(workflow, /Core main drifted during staging runtime promotion/);
  assert.match(workflow, /echo "old_deployment_id=\$old_deployment_id" >> "\$GITHUB_OUTPUT"/);
  assert.match(workflow, /deployment_nonce="\$\(cat \/proc\/sys\/kernel\/random\/uuid\)"/);
  assert.match(workflow, /deployment_marker="PINO_STAGING_RUNTIME_EVIDENCE:\$\{CORE_SHA\}:\$\{GITHUB_RUN_ID\}:\$\{GITHUB_RUN_ATTEMPT\}:\$\{deployment_nonce\}"/);
  assert.match(workflow, /echo "deployment_marker=\$deployment_marker" >> "\$GITHUB_OUTPUT"/);
  assert.match(workflow, /--message "\$deployment_marker"/);
  assert.match(workflow, /annotations\["workers\/message"\]/);
  assert.match(workflow, /WRANGLER_OUTPUT_FILE_PATH="\$deploy_output" npx wrangler versions deploy/);
  assert.match(workflow, /select\(\.type == "version-deploy"\) \| \.deployment_id/);
  assert.match(workflow, /Staging version promotion command failed after mutation may have started/);
  assert.match(workflow, /No staging deployment ID returned by promotion/);
  const deployStep = workflow.slice(workflow.indexOf("- name: Upload and promote exact staging Core version"), workflow.indexOf("- name: Prove governed Center-agent source against active Core"));
  assert.ok(deployStep.indexOf('echo "promotion_attempted=true"') < deployStep.indexOf('WRANGLER_OUTPUT_FILE_PATH="$deploy_output" npx wrangler versions deploy'));
  assert.ok(deployStep.indexOf('.deployment_id // empty') > deployStep.indexOf('WRANGLER_OUTPUT_FILE_PATH="$deploy_output" npx wrangler versions deploy'));
  assert.ok(deployStep.indexOf('.deployment_id // empty') < deployStep.indexOf('current="$(curl -fsS'));
  assert.match(workflow, /Unexpected staging deployment drift during runtime evidence/);
  assert.match(workflow, /Expected staging candidate is not active during runtime evidence/);
  assert.equal((workflow.match(/verify_candidate_serving/g) ?? []).length, 11);
  for (const [stepName, probeNeedle] of [
    ["Prove governed Center-agent source against active Core", "api/workforce-center-network/heartbeat"],
    ["Bootstrap Founder and synthetic Staff for runtime evidence", "ops/vitest.workforce-onboarding-staging.config.ts"],
    ["Run private Open Studio staging probe", "ops/vitest.open-studio-control-loop-staging.config.ts"],
  ]) {
    const start = workflow.indexOf(`- name: ${stepName}`);
    const end = workflow.indexOf("\n      - name:", start + 1);
    const section = workflow.slice(start, end < 0 ? undefined : end);
    assert.ok(section.indexOf("verify_candidate_serving") < section.indexOf(probeNeedle));
    assert.ok(section.lastIndexOf("verify_candidate_serving") > section.indexOf(probeNeedle));
  }
  const passStart = workflow.indexOf("- name: Report staging PASS");
  const passEnd = workflow.indexOf("\n      - name:", passStart + 1);
  const passSection = workflow.slice(passStart, passEnd);
  assert.ok(passSection.indexOf("verify_candidate_serving") < passSection.indexOf("OPEN_STUDIO_CORE_STAGING_DEPLOY: PASS"));
  assert.match(workflow, /promotion_attempted=true/);
  assert.match(workflow, /steps\.deploy\.outputs\.promotion_attempted == 'true'/);
  assert.match(workflow, /if: always\(\) && steps\.deploy\.outputs\.promotion_attempted == 'true'.*steps\.pass\.outcome != 'success'/);
  assert.match(workflow, /Report staging failure[\s\S]*if: always\(\) && steps\.pass\.outcome != 'success'/);
  assert.match(workflow, /id: pass/);
  assert.doesNotMatch(workflow, /Staging reset run:/);
  assert.match(workflow, /Refusing to overwrite unexpected staging active version during rollback/);
  assert.match(workflow, /Refusing to overwrite unexpected staging candidate deployment during rollback/);
  assert.match(workflow, /Cannot prove failed promotion is the exact sole deployment after the pinned staging baseline/);
  assert.match(workflow, /previous_deployment="\$\(jq -r '\.result\.deployments\[1\]\.id/);
  assert.match(workflow, /deployment_marker_now=.*workers\/message/);
  assert.match(workflow, /candidate_marker="\$\{\{ steps\.deploy\.outputs\.deployment_marker \}\}"/);
  assert.match(workflow, /deployment_marker_now" = "\$candidate_marker/);
  assert.match(workflow, /Refusing unexpected same-version staging deployment drift during rollback/);
  assert.match(workflow, /candidate_deployment="\$\{\{ steps\.deploy\.outputs\.deployment_id \}\}"/);
  assert.match(workflow, /Prior staging Core version was not restored/);
  assert.ok(workflow.indexOf('echo "promotion_attempted=true"') < workflow.indexOf('npx wrangler versions deploy "${version_id}@100%"'));
  assert.ok(workflow.indexOf('Core main drifted before staging runtime promotion') < workflow.indexOf('npx wrangler versions deploy "${version_id}@100%"'));
  assert.ok(workflow.indexOf('Core main drifted during staging runtime promotion') > workflow.indexOf('npx wrangler versions deploy "${version_id}@100%"'));
  assert.match(workflow, /secrets\.PINO_STAGING_CENTER_NETWORK_AGENT_TOKEN/);
  assert.match(workflow, /TEAM_STAGING_URL: https:\/\/pino-team-os-staging\.minhtri-van42\.workers\.dev/);
  assert.match(workflow, /TEAM_STAGING_WORKER: pino-team-os-staging/);
  assert.match(workflow, /Cannot resolve active Team staging deployment/);
  assert.match(workflow, /workers\/tag/);
  assert.doesNotMatch(workflow, /repos\/vmtct\/pino-team-os\/commits\/\$\{team_sha_ref\}/);
  assert.match(workflow, /workforce-staging-\$\{expected_team_sha:0:12\}-run-\$\{expected_team_run\}/);
  assert.match(workflow, /Workforce staging \$\{expected_team_sha\} run \$\{expected_team_run\}/);
  assert.match(workflow, /Active Team staging version does not match the exact version recorded by the selected trusted Team run/);
  assert.match(workflow, /Active Team staging version is not bound to the selected trusted Team staging run/);
  assert.match(workflow, /PINO_WORKFORCE_NETWORK_CORE/);
  assert.match(workflow, /WorkforceNetworkPresenceControlPlane/);
  assert.match(workflow, /echo "team_deployment_id=\$team_deployment_id"/);
  assert.match(workflow, /echo "team_version=\$team_version"/);
  assert.match(workflow, /echo "team_sha=\$team_sha"/);
  assert.ok((workflow.match(/verify_team_serving/g) ?? []).length >= 5);
  assert.match(workflow, /Team staging SHA:/);
  assert.match(workflow, /Team staging run:/);
  assert.match(workflow, /Team staging version:/);
  assert.match(workflow, /Team staging deployment:/);
  assert.match(workflow, /SELECT id FROM centers WHERE center_key='can-tho' AND status='active'/);
  assert.match(workflow, /echo "center_id=\$center_id" >> "\$GITHUB_OUTPUT"/);
  assert.match(workflow, /Prove governed Center-agent source against active Core/);
  assert.match(workflow, /api\/workforce-center-network\/heartbeat/);
  assert.match(workflow, /Authorization: Bearer \${CENTER_AGENT_SOURCE}/);
  assert.match(workflow, /Governed Center-agent source was rejected by active staging Core/);
  assert.match(workflow, /Center-agent governed source authentication: PASS/);
  assert.match(workflow, /\.data\.centerId == \$centerId and \.data\.status == "ACTIVE"/);
  assert.match(workflow, /staging-only Center heartbeat and\/or Founder\/Staff evidence rows/);
  assert.doesNotMatch(workflow, /secrets\.PINO_STAGING_STAFF_EMAIL|secrets\.PINO_STAGING_STAFF_PASSWORD/);
  assert.match(workflow, /PRACTICE_PUBLICATION_HMAC_KEY_V1 CENTER_NETWORK_AGENT_TOKEN/);
  assert.match(workflow, /vitest\.workforce-onboarding-staging\.config\.ts/);
  assert.match(workflow, /workforce-staging-team-auth\.json/);
  assert.match(workflow, /stat -c '%a'.*600/);
  assert.match(workflow, /PINO_STAGING_STAFF_EMAIL="\$staff_email" PINO_STAGING_STAFF_PASSWORD="\$staff_password"/);
  assert.match(workflow, /Verify Team staff-auth login and status on exact composed runtime/);
  assert.match(workflow, /api\/staff-auth\/login/);
  assert.match(workflow, /api\/staff-auth\/status/);
  assert.match(workflow, /\.data\.authenticated == true/);
  assert.match(workflow, /Team staff-auth login\/status on exact composed runtime: PASS/);
  assert.doesNotMatch(onboarding, /PINO_STAGING_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL|STAGING_FOUNDER_RECOVERY_PASSWORD|REQUIRE_CLEAN_FOUNDER_BOOTSTRAP/);
  assert.match(onboarding, /PRACTICE_PUBLICATION_HMAC_KEY_V1 CENTER_NETWORK_AGENT_TOKEN/);
    assert.match(probe, /PINO_STAGING_FOUNDER_EMAIL/);
  assert.match(probe, /PINO_STAGING_FOUNDER_PASSWORD/);
  assert.match(probe, /randomInt\(0,1_000_000\).*padStart\(6,"0"\)/);
  assert.doesNotMatch(probe, /STAFF_PIN_CODE="246810"/);
  assert.match(probe, /passwords\.login\(\{email,password\}\)/);
  assert.match(probe, /login\.userId===row\.founder_user_id&&login\.email===row\.normalized_email&&row\.normalized_email===email/);
  assert.match(probe, /STAGING_FOUNDER_BOOTSTRAP_LOGIN_DRIFT/);
  assert.match(probe, /REQUIRE_CLEAN_FOUNDER_BOOTSTRAP/);
  assert.match(probe, /STAGING_FOUNDER_NOT_CREATED_BY_REVIEWED_RUNTIME/);
  assert.match(probe, /STAGING_FOUNDER_PASSWORD_NOT_CREATED_BY_REVIEWED_RUNTIME/);
  assert.match(probe, /STAGING_FOUNDER_BOOTSTRAP_MISSING/);
  const founderResolver = probe.slice(probe.indexOf("async function founderPrincipal"), probe.indexOf("async function ensureManager"));
  assert.equal((founderResolver.match(/passwords\.login/g) ?? []).length, 1);
  const loginAt = founderResolver.indexOf("passwords.login");
  for (const precondition of ["STAGING_FOUNDER_BOOTSTRAP_NOT_CLEAN","STAGING_FOUNDER_BOOTSTRAP_MISSING","STAGING_FOUNDER_EXISTING_CREDENTIAL_REQUIRED"]) {
    assert.ok(founderResolver.indexOf(precondition) >= 0 && founderResolver.indexOf(precondition) < loginAt);
  }
  assert.match(founderResolver, /if\(clean\)\{[\s\S]*?assert\(!before,"STAGING_FOUNDER_BOOTSTRAP_NOT_CLEAN"\);[\s\S]*?\}else\{[\s\S]*?assert\(before,"STAGING_FOUNDER_BOOTSTRAP_MISSING"\);/);
  assert.match(founderResolver, /login\.founderBootstrapCreated===true/);
  assert.match(founderResolver, /login\.founderPasswordCredentialCreated===true/);
  assert.match(founderResolver, /login\.founderBootstrapCreated===false&&login\.founderPasswordCredentialCreated===false/);
  assert.match(founderResolver, /STAGING_FOUNDER_IDENTITY_DRIFT/);
  assert.match(probe, /bo\.executeWithStaffPassword\(\{method:"GET",path:"ho\/admission"\},founder\.token\)/);
  assert.match(probe, /bo\.executeWithStaffPassword\(\{method:"POST",path:`workforce\/staff-registration-requests\/\$\{pending\.id\}\/approve`/);
  assert.doesNotMatch(probe, /bootstrapRegistration\.approve\(/);
  assert.doesNotMatch(probe, /STAFF_REGISTRATION_PII_KEY/);
  const index = await readFile("src/index.ts", "utf8");
  assert.match(index, /founderBootstrapCreated:bootstrap\.created/);
  assert.match(index, /founderPasswordCredentialCreated:bootstrap\.passwordCredentialCreated/);
  assert.match(workflow, /export REQUIRE_CLEAN_FOUNDER_BOOTSTRAP=true/);
  assert.match(workflow, /unset REQUIRE_CLEAN_FOUNDER_BOOTSTRAP/);
  assert.match(workflow, /Core main drifted before Founder runtime evidence/);
  assert.match(workflow, /Staging Founder D1 state is not clean immediately before reviewed-runtime bootstrap/);
  const strictStep = workflow.indexOf("Bootstrap Founder and synthetic Staff for runtime evidence");
  const strictGuard = workflow.indexOf("Staging Founder D1 state is not clean immediately before reviewed-runtime bootstrap");
  const strictProbe = workflow.indexOf("ops/vitest.workforce-onboarding-staging.config.ts", strictStep);
  assert.ok(strictStep >= 0 && strictGuard > strictStep && strictProbe > strictGuard);
  assert.ok(probe.indexOf("const founder=await founderPrincipal(db,passwords)") < probe.indexOf("await ensurePermissionRegistry(db,context)"));
  assert.match(probe, /writeFile\(TEAM_AUTH_FILE.*mode:0o600/);
});


test("paginated receipt history selects a newer HOLD after a page-1 PASS", () => {
  const filler = Array.from({ length: 99 }, (_, index) => ({
    user: { login: "someone" },
    body: `noise-${index}`,
    created_at: `2026-09-08T00:${String(index % 60).padStart(2, "0")}:00Z`,
  }));
  const pass = {
    user: { login: "github-actions[bot]" },
    body: "STAGING_FOUNDER_AUTH_SECRET_BOOTSTRAP: PASS\\nCore source: sha",
    created_at: "2026-09-08T01:00:00Z",
  };
  const hold = {
    user: { login: "github-actions[bot]" },
    body: "STAGING_FOUNDER_AUTH_SECRET_BOOTSTRAP: HOLD\\nCore source: sha",
    created_at: "2026-09-08T01:01:00Z",
  };
  const pages = [[...filler, pass], [hold]];
  const selected = pages.flat()
    .filter((comment) => comment.user.login === "github-actions[bot]" && /^(STAGING_FOUNDER_AUTH_SECRET_BOOTSTRAP: (?:PASS|HOLD|REJECTED))/.test(comment.body))
    .sort((left, right) => left.created_at.localeCompare(right.created_at))
    .at(-1);
  assert.match(selected?.body ?? "", /^STAGING_FOUNDER_AUTH_SECRET_BOOTSTRAP: HOLD/);
});


test("PAP-2831 IAP key is an explicit create-if-absent Staging secret with canonical AES-256 encoding", async () => {
  const text = await source();
  assert.match(text, /IAP_SESSION_ENVELOPE_KEY\) target_iap=true ;;/);
  assert.match(text, /echo "target_iap=\$target_iap" >> "\$GITHUB_OUTPUT"/);
  assert.match(text, /for binding in STAFF_REGISTRATION_PII_KEY PRACTICE_PUBLICATION_HMAC_KEY_V1 CENTER_NETWORK_AGENT_TOKEN IAP_SESSION_ENVELOPE_KEY; do/);
  assert.match(text, /if \[ "\$\{\{ steps\.gate\.outputs\.target_iap \}\}" = "true" \] && \[ "\$\{\{ steps\.preflight\.outputs\.iap_session_envelope_key \}\}" = "false" \]; then\s+add_generated IAP_SESSION_ENVELOPE_KEY\s+fi/);
  assert.match(text, /IAP_SESSION_ENVELOPE_KEY:\$\{\{ steps\.gate\.outputs\.target_iap \}\}/);
  assert.match(text, /IAP_SESSION_ENVELOPE_KEY: \$\{iap_state\}/);
  assert.match(text, /echo "::add-mask::\$secret"/);
  assert.match(text, /assert-live-issue-authority\.sh/);
  assert.match(text, /assert-pre-ga-resettable\.sh/);
  assert.match(text, /versions secret bulk "\$file" --env staging/);
  assert.match(text, /Staging deployment changed during secret bootstrap/);
  assert.doesNotMatch(text, /versions secret (?:put|bulk).*--env production/);
  const generated = text.match(/secret="\$\(node -e '([^'\r\n]+)'\)"/);
  assert.ok(generated, "exact generation command absent");
  assert.equal(generated[1], 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))');
  const { randomBytes } = await import("node:crypto");
  const sample = randomBytes(32).toString("base64url");
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(sample));
  assert.equal(Buffer.from(sample, "base64url").length, 32);
  assert.ok(Buffer.from(sample, "base64url").toString("base64url") === sample);
  const cfg = JSON.parse(await readFile("wrangler.jsonc", "utf8"));
  for (const e of [cfg, cfg.env.staging, cfg.env.production]) {
    assert.ok(!Object.hasOwn(e.vars ?? {}, "IAP_SESSION_ENVELOPE_KEY"), "no plaintext key");
  }
  assert.ok(!(cfg.env.production.secrets?.required ?? []).includes("IAP_SESSION_ENVELOPE_KEY"), "no production key");
});
