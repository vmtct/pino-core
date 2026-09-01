import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectCare, setCareHandoff } from "./slice-care-lib.mjs";
import { buildMergeReadyHandoff, validateMergeReadyAudit, validateMergeReadyLive } from "./lib/merge-ready.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const registry = JSON.parse(readFileSync(join(root, "docs/features/feature-registry.json"), "utf8"));
const controlPolicy = JSON.parse(readFileSync(join(root, ".pino/control-plane-policy.json"), "utf8"));
const feature = registry.features.find((item) => item.featureCode === String(args.feature || "").toUpperCase() || item.featureId === args.feature);
if (!feature) fail("Use --feature <Feature-Code|featureId> with one canonical active feature");
if (!args.project) fail("MERGE_READY requires --project <Project-Code>");
if (!args.auditReport) fail("MERGE_READY requires --audit-report <canonical PRE-MAIN report.json>");

const care = inspectCare({ root, feature, projectCode: args.project.toUpperCase(), storePath: args.store });
if (care.status !== "ACTIVE" || care.relation !== "OWNED_BY_THIS_PROJECT" || care.materialEditGuard !== "PASS") {
  fail(`Active same-project care is required; got ${care.status}/${care.relation}/${care.materialEditGuard}`);
}
if (!care.owner?.repo || !care.owner?.prNumber) fail("Care record must carry repository + PR number before MERGE_READY");

let audit;
try { audit = JSON.parse(readFileSync(resolve(args.auditReport), "utf8")); }
catch (error) { fail(`Invalid audit report: ${error.message}`); }
const auditFailures = validateMergeReadyAudit(audit, { featureCode: feature.featureCode, featureId: feature.featureId, repo: care.owner.repo });
if (auditFailures.length) fail(`Audit evidence is not MERGE_READY: ${auditFailures.join(", ")}`);
let pr = null;
let checkRuns = [];
let targetMainSha = audit.mainSha;
let coreMainSha = audit.authoritySha;
if (!args.store) {
  try {
    pr = ghJson(["api", `repos/${care.owner.repo}/pulls/${care.owner.prNumber}`]);
    const targetMain = ghJson(["api", `repos/${care.owner.repo}/branches/main`]);
    targetMainSha = targetMain?.commit?.sha ?? null;
    const coreMain = ghJson(["api", "repos/vmtct/pino-core/branches/main"]);
    coreMainSha = coreMain?.commit?.sha ?? null;
    const checks = ghJson(["api", `repos/${care.owner.repo}/commits/${audit.candidateSha}/check-runs?per_page=100`]);
    checkRuns = checks?.check_runs ?? [];
  } catch (error) {
    fail(`Live GitHub MERGE_READY evidence unavailable: ${error.message}`);
  }
  const requiredCheckNames = controlPolicy.devSession?.requiredCiChecksByRepository?.[care.owner.repo] ?? [];
  const liveFailures = validateMergeReadyLive({ audit, pr, targetMainSha, coreMainSha, checkRuns, requiredCheckNames });
  if (liveFailures.length) fail(`Live evidence is not MERGE_READY: ${liveFailures.join(", ")}`);
}

const handoff = buildMergeReadyHandoff({ audit, checkRuns, prUrl: pr?.html_url ?? null });
const persisted = setCareHandoff({
  root,
  feature,
  projectCode: args.project.toUpperCase(),
  handoff,
  storePath: args.store,
});

const report = {
  state: "MERGE_READY",
  queueTarget: "CONTROL_TOWER_MERGE_QUEUE",
  featureCode: feature.featureCode,
  featureId: feature.featureId,
  projectCode: args.project.toUpperCase(),
  repo: persisted.record.repo,
  prNumber: persisted.record.prNumber,
  candidateSha: handoff.candidateSha,
  targetMainSha: handoff.targetMainSha,
  authoritySha: handoff.authoritySha,
  auditRisk: handoff.auditRisk,
  auditSource: handoff.auditSource,
  queuedAt: handoff.queuedAt,
  evidenceMode: args.store ? "FILE_STORE_TEST" : "LIVE_GITHUB",
};
output(report);
function ghJson(parts) {
  const text = execFileSync("gh", parts, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024 });
  return JSON.parse(text || "{}");
}

function output(value) {
  if (args.json) console.log(JSON.stringify(value, null, 2));
  else {
    console.log("PINO DEV SESSION HANDOFF");
    console.log(`State: ${value.state}`);
    console.log(`Feature: ${value.featureCode}`);
    console.log(`PR: ${value.repo}#${value.prNumber}`);
    console.log(`Candidate: ${value.candidateSha}`);
    console.log(`Queue: ${value.queueTarget}`);
  }
}

function parseArgs(values) {
  const parsed = { json: false };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--json") parsed.json = true;
    else if (["--feature", "--project", "--audit-report", "--store"].includes(value)) {
      const next = values[++index];
      if (!next) fail(`${value} requires a value`);
      parsed[value.slice(2).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = next;
    } else fail(`Unknown argument ${value}`);
  }
  return parsed;
}

function fail(message) {
  console.error(`PINO MERGE_READY blocked: ${message}`);
  process.exit(2);
}
