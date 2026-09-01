import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { listCare } from "./slice-care-lib.mjs";
import { evaluateQueuedHandoff } from "./lib/merge-ready.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const controlPolicy = JSON.parse(readFileSync(join(root, ".pino/control-plane-policy.json"), "utf8"));
let records;
try { records = listCare({ root, storePath: args.store, offline: false }); }
catch (error) { fail(`PLT-CARE queue source unavailable: ${error.message}`); }

records = records.filter((record) => record.state === "ACTIVE" && record.handoff?.state === "MERGE_READY");
if (args.project) records = records.filter((record) => record.projectCode === args.project.toUpperCase());
if (args.repo) records = records.filter((record) => record.repo === args.repo);

const rows = [];
for (const record of records) {
  if (args.store) {
    rows.push({
      queueState: "STORED_TEST_ONLY",
      blockers: ["LIVE_RECHECK_REQUIRED"],
      featureCode: record.featureCode,
      featureId: record.featureId,
      projectCode: record.projectCode,
      repo: record.repo,
      prNumber: record.prNumber,
      queuedAt: record.handoff.queuedAt,
      candidateSha: record.handoff.candidateSha,
      auditRisk: record.handoff.auditRisk,
      auditSource: record.handoff.auditSource,
    });
    continue;
  }
  let pr;
  let targetMainSha;
  let coreMainSha;
  let checkRuns;
  try {
    pr = ghJson(["api", `repos/${record.repo}/pulls/${record.prNumber}`]);
    const targetMain = ghJson(["api", `repos/${record.repo}/branches/main`]);
    targetMainSha = targetMain?.commit?.sha ?? null;
    const coreMain = ghJson(["api", "repos/vmtct/pino-core/branches/main"]);
    coreMainSha = coreMain?.commit?.sha ?? null;
    const checks = ghJson(["api", `repos/${record.repo}/commits/${record.handoff.candidateSha}/check-runs?per_page=100`]);
    checkRuns = checks?.check_runs ?? [];
  } catch (error) {
    rows.push(baseRow(record, "RECHECK_REQUIRED", [`LIVE_RECHECK_UNAVAILABLE: ${error.message}`]));
    continue;
  }
  const requiredCheckNames = controlPolicy.devSession?.requiredCiChecksByRepository?.[record.repo] ?? [];
  rows.push(evaluateQueuedHandoff({ record, pr, targetMainSha, coreMainSha, checkRuns, requiredCheckNames }));
}

rows.sort((left, right) => {
  const leftReady = left.queueState === "READY" ? 0 : 1;
  const rightReady = right.queueState === "READY" ? 0 : 1;
  return leftReady - rightReady || String(left.queuedAt).localeCompare(String(right.queuedAt));
});const report = {
  schemaVersion: 1,
  command: "merge-queue",
  authority: "CONTROL_TOWER_QUEUE_ONLY",
  mergeExecutionAuthority: "NONE",
  generatedAt: new Date().toISOString(),
  readyCount: rows.filter((row) => row.queueState === "READY").length,
  rows,
};

output(report);

function baseRow(record, queueState, blockers) {
  return {
    queueState,
    blockers,
    featureCode: record.featureCode,
    featureId: record.featureId,
    projectCode: record.projectCode,
    repo: record.repo,
    prNumber: record.prNumber,
    queuedAt: record.handoff?.queuedAt ?? null,
    candidateSha: record.handoff?.candidateSha ?? null,
    auditRisk: record.handoff?.auditRisk ?? null,
    auditSource: record.handoff?.auditSource ?? null,
  };
}function ghJson(parts) {
  const text = execFileSync("gh", parts, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(text || "{}");
}

function output(value) {
  if (args.json) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  console.log("PINO CONTROL TOWER — MERGE QUEUE");
  console.log(`Authority: ${value.authority}; merge execution: ${value.mergeExecutionAuthority}`);
  console.log(`Ready: ${value.readyCount}/${value.rows.length}`);
  for (const row of value.rows) {
    const blockers = row.blockers?.length ? ` [${row.blockers.join(", ")}]` : "";
    console.log(`${row.queueState.padEnd(16)} ${row.featureCode.padEnd(14)} ${row.repo}#${row.prNumber}${blockers}`);
  }
}function parseArgs(values) {
  const parsed = { json: false, project: null, repo: null, store: null };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--json") parsed.json = true;
    else if (["--project", "--repo", "--store"].includes(value)) {
      const next = values[++index];
      if (!next) fail(`${value} requires a value`);
      parsed[value.slice(2)] = next;
    } else fail(`Unknown argument ${value}`);
  }
  return parsed;
}

function fail(message) {
  console.error(`PINO merge queue blocked: ${message}`);
  process.exit(2);
}
