import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { careMutationVisible, claimCare, heartbeatCare, inspectCare, listCare, loadCareConfig, releaseCare, resolveProject, waitForCareMutation } from "./slice-care-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const action = args.action ?? "status";
const registry = JSON.parse(readFileSync(join(root, "docs/features/feature-registry.json"), "utf8"));
const retiredRegistry = JSON.parse(readFileSync(join(root, "docs/features/retired-feature-registry.json"), "utf8"));
const config = loadCareConfig(root);
const projectCode = (args.project ?? process.env.PINO_PROJECT_CODE ?? "").toUpperCase() || null;

if (projectCode && !resolveProject(config, projectCode)) fail(`Unknown Project-Code ${projectCode}`);

if (action === "list") {
  const records = listCare({ root, storePath: args.store, offline: args.offline });
  const filtered = args.domain ? records.filter((record) => record.domain === args.domain.toUpperCase()) : records;
  if (args.json) console.log(JSON.stringify(filtered, null, 2));
  else printList(filtered);
  process.exit(0);
}

const feature = resolveFeature(args.feature);
const repo = args.repo ?? detectRepo();
const branch = args.branch ?? detectBranch();

try {
  if (action === "status") {
    const result = inspectCare({ root, feature, projectCode, storePath: args.store, offline: args.offline });
    output(result);
  } else if (action === "claim") {
    if (!projectCode) fail("claim requires --project <Project-Code> or PINO_PROJECT_CODE");
    const result = claimCare({
      root, feature, projectCode, repo, branch,
      prNumber: args.pr ? Number(args.pr) : null,
      leaseHours: args.leaseHours ? Number(args.leaseHours) : null,
      transfer: args.transfer, founderApproved: args.founderApproved,
      reason: args.reason, storePath: args.store,
    });
    outputConfirmedMutation("claim");
    if (!args.json) console.log(`Care claim persisted${result.issueUrl ? `: ${result.issueUrl}` : "."}`);
  } else if (action === "heartbeat") {
    if (!projectCode) fail("heartbeat requires --project <Project-Code> or PINO_PROJECT_CODE");
    heartbeatCare({ root, feature, projectCode, repo, branch, prNumber: args.pr ? Number(args.pr) : null, storePath: args.store });
    outputConfirmedMutation("heartbeat");
  } else if (action === "release") {
    if (!projectCode) fail("release requires --project <Project-Code> or PINO_PROJECT_CODE");
    releaseCare({ root, feature, projectCode, founderApproved: args.founderApproved, reason: args.reason, storePath: args.store });
    outputConfirmedMutation("release");
  } else {
    fail(`Unsupported care action ${action}`);
  }
} catch (error) {
  fail(error.message);
}

function outputConfirmedMutation(mutationAction) {
  const result = waitForCareMutation({
    inspect: () => inspectCare({ root, feature, projectCode, storePath: args.store }),
    action: mutationAction,
    projectCode,
  });
  if (!careMutationVisible(result, mutationAction, projectCode)) {
    fail(`${feature.featureCode} ${mutationAction} persisted but read-back did not converge; do not begin material work until care status is visible.`);
  }
  output(result);
}

function resolveFeature(value) {
  if (!value) fail(`${action} requires --feature <featureCode|featureId>`);
  const feature = registry.features.find((item) => item.featureCode.toUpperCase() === value.toUpperCase() || item.featureId === value);
  if (!feature) {
    const retired = retiredRegistry.retiredFeatures.find((item) => item.featureCode.toUpperCase() === value.toUpperCase() || item.featureId === value);
    if (retired) fail(`Feature ${retired.featureCode} is RETIRED and cannot be cared for; use active successor(s): ${retired.successorFeatureIds.join(", ")}`);
    fail(`Unknown feature ${value}`);
  }
  return feature;
}

function detectRepo() {
  try {
    const remote = execFileSync("git", ["-C", process.cwd(), "remote", "get-url", "origin"], { encoding: "utf8" }).trim();
    const match = remote.replace(/\.git$/, "").match(/([^/:]+\/[^/]+)$/);
    return match?.[1] ?? null;
  } catch { return null; }
}

function detectBranch() {
  try { return execFileSync("git", ["-C", process.cwd(), "branch", "--show-current"], { encoding: "utf8" }).trim() || null; }
  catch { return null; }
}

function output(result) {
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log("PINO SLICE CARE\n");
  line("Status", result.status);
  line("Relation", result.relation);
  line("Current project", result.currentProject ? `${result.currentProject.projectCode} — ${result.currentProject.projectName ?? ""}` : "UNKNOWN");
  line("Care owner", result.owner ? `${result.owner.projectCode} — ${result.owner.projectName}` : "NONE");
  line("Owner branch", result.owner?.branch ?? null);
  line("Owner PR", result.owner?.prNumber ?? null);
  line("Freshness", result.freshnessAt ?? null);
  line("Lease hours", result.leaseHours ?? null);
  line("Issue", result.issueUrl ?? null);
  line("Material edit guard", result.materialEditGuard);
  if (result.error) line("Care error", result.error);
}

function printList(records) {
  if (!records.length) {
    console.log("No PINO slice care claims found.");
    return;
  }
  console.log("Feature".padEnd(20), "Project".padEnd(12), "State".padEnd(10), "Branch");
  for (const record of records.sort((a, b) => a.featureCode.localeCompare(b.featureCode))) {
    console.log(record.featureCode.padEnd(20), String(record.projectCode ?? "-").padEnd(12), String(record.state ?? "-").padEnd(10), record.branch ?? "-");
  }
}

function line(label, value) {
  console.log(`${label.padEnd(22)} ${value ?? "UNKNOWN"}`);
}

function parseArgs(values) {
  const parsed = {};
  let index = 0;
  if (values[0] && !values[0].startsWith("--")) {
    parsed.action = values[0];
    index = 1;
  }
  for (; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--json") parsed.json = true;
    else if (value === "--offline") parsed.offline = true;
    else if (value === "--transfer") parsed.transfer = true;
    else if (value === "--founder-approved") parsed.founderApproved = true;
    else if (["--feature", "--project", "--repo", "--branch", "--pr", "--lease-hours", "--reason", "--domain", "--store"].includes(value)) {
      parsed[toKey(value)] = values[++index];
    } else fail(`Unknown argument ${value}`);
  }
  return parsed;
}

function toKey(value) {
  return value.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function fail(message) {
  console.error(`PINO slice care blocked: ${message}`);
  process.exit(2);
}
