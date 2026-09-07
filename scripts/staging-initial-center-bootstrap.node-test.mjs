import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const workflow = fs.readFileSync(".github/workflows/staging-initial-center-bootstrap.yml", "utf8");
const operator = fs.readFileSync("ops/staging-initial-center-bootstrap.ts", "utf8");
const governed = fs.readFileSync("src/modules/center/application/governed-staging-bootstrap.ts", "utf8");
const centerBootstrap = fs.readFileSync("src/modules/center/application/bootstrap.ts", "utf8");
const centerRepository = fs.readFileSync("src/modules/center/infrastructure/d1/center-repository.ts", "utf8");

function occurrences(value, pattern) {
  return [...value.matchAll(pattern)].length;
}

test("workflow binds exact repo, Founder actor, title, SHA, token, merged provenance, and exact-main push CI", () => {
  assert.ok(occurrences(workflow, /staging-initial-center-bootstrap-authorization\.mjs/g) >= 2);
  assert.match(workflow, /--arg repository "\$GITHUB_REPOSITORY"/);
  assert.match(workflow, /--arg eventActor "\$EVENT_ACTOR"/);
  assert.match(workflow, /--arg eventAction "\$EVENT_ACTION"/);
  assert.match(workflow, /merge_commit_sha|commits\/\$\{(?:main_sha|CORE_SHA)\}\/pulls/);
  assert.match(workflow, /actions\/workflows\/ci\.yml/);
});

test("workflow independently re-resolves authorization immediately before D1 mutation", () => {
  assert.ok(occurrences(workflow, /gh api "\/repos\/\$\{GITHUB_REPOSITORY\}\/issues\/\$\{ISSUE_NUMBER\}"/g) >= 2);
  assert.ok(occurrences(workflow, /git\/ref\/heads\/main/g) >= 2);
  assert.match(workflow, /commits\/\$\{main_sha\}\/pulls/);
  assert.match(workflow, /commits\/\$\{CORE_SHA\}\/pulls/);
  assert.ok(occurrences(workflow, /actions\/workflows\/ci\.yml\/runs/g) >= 2);
  assert.match(workflow, /Revalidate authorization immediately before staging mutation/);
  assert.match(workflow, /Main advanced after authorization gate/);
});

test("workflow serializes execution, checks out exact SHA, and uses staging-only remote D1", () => {
  assert.match(workflow, /group: staging-initial-center-bootstrap/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /ref: \$\{\{ steps\.gate\.outputs\.core_sha \}\}/);
  assert.match(operator, /wrangler\.workforce-onboarding-staging\.jsonc/);
  assert.match(operator, /remoteBindings:\s*true/);
  assert.doesNotMatch(operator, /pino-core-prod|--env production|production D1/i);
  assert.doesNotMatch(workflow, /wrangler[^\n]*(--env production|pino-core-prod)/);
  assert.doesNotMatch(workflow, /secret put|versions deploy|wrangler deploy/);
});

test("governed command reuses canonical Center owner semantics and atomically couples Center, receipt, and audit", () => {
  assert.match(centerBootstrap, /INITIAL_CENTER_MEANING/);
  assert.match(centerBootstrap, /createInitialCenterCandidate/);
  assert.match(centerBootstrap, /matchesInitialCenterMeaning/);
  assert.match(governed, /ensureInitialCenter\(governedCenters, normalized\.now\)/);
  assert.match(governed, /class GovernedStagingCenterRepository implements CenterRepository/);
  assert.match(governed, /matchesInitialCenterMeaning/);
  assert.match(governed, /D1AtomicWriter/);
  assert.match(governed, /command_receipts/);
  assert.match(governed, /PLT_STAGING_INITIAL_CENTER_BOOTSTRAPPED/);
  assert.match(governed, /this\.centers\.prepareInsert\(candidate\)/);
  assert.match(centerRepository, /prepareInsert\(center: Center\)/);
  assert.match(centerRepository, /prepareInsertIfMissing\(center: Center\)/);
});

test("receipt identity is bound to exact Core SHA plus Founder issue and replay is fingerprint protected", () => {
  assert.match(governed, /idempotencyKeyHash = await sha256Hex\(`v1\\n\$\{normalizedSha\}\\n\$\{issue\}`\)/);
  assert.match(governed, /request_fingerprint !== requestFingerprint/);
  assert.match(governed, /receipt was reused with a different request fingerprint/);
  assert.match(governed, /transition: "CREATED" \| "REPLAYED" \| "EXISTING"/);
});

test("audit provenance is system-authored and records Founder authorization, workflow run, and approved Center meaning", () => {
  assert.match(governed, /\{ type: "system", id: null \}/);
  assert.match(governed, /authorizationRepository: AUTHORIZATION_REPOSITORY/);
  assert.match(governed, /authorizationActor: AUTHORIZATION_ACTOR/);
  assert.match(governed, /authorizationIssueNumber/);
  assert.match(governed, /workflowRunId/);
  assert.match(governed, /beforeState: "ABSENT"/);
  assert.match(governed, /centerKey: candidate\.key/);
  assert.match(governed, /displayName: candidate\.displayName/);
  assert.match(governed, /timeZone: candidate\.timeZone/);
  assert.match(governed, /status: candidate\.status/);
});



test("workflow normalizes noisy operator stdout through a fail-closed result gate", () => {
  assert.match(workflow, /raw_output=\"\$\(npx tsx ops\/staging-initial-center-bootstrap\.ts\)\"/);
  assert.match(workflow, /staging-initial-center-bootstrap-result\.mjs --core-sha \"\$CORE_SHA\" --issue \"\$ISSUE_NUMBER\"/);
  assert.match(workflow, /result evidence was not machine-readable or semantically valid/);
  assert.match(workflow, /reconcile D1 state before any retry/);
});

test("workflow reports only non-secret Center/receipt evidence and never grants production mutation", () => {
  assert.match(workflow, /Transition: %s/);
  assert.match(workflow, /Receipt hash: %s/);
  assert.match(workflow, /No production mutation was authorized/);
  assert.match(workflow, /"\$CORE_SHA" "\$GITHUB_RUN_ID" "\$center_id" "\$transition" "\$receipt_hash"/);
  assert.doesNotMatch(workflow, /echo\s+["\']?\$\{?CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(workflow, /set -x/);
  assert.match(operator, /GITHUB_RUN_ID/);
  assert.match(operator, /ISSUE_NUMBER/);
  assert.match(operator, /CORE_SHA/);
});
