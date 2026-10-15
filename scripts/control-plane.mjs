import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { listCare, loadCareConfig, resolveProject } from "./slice-care-lib.mjs";
import { derivePlannerRow, normalizeExactEntry } from "./lib/control-plane.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const command = args.command ?? "status";
const registry = readJson(join(root, "docs/features/feature-registry.json"));
const policy = readJson(join(root, ".pino/control-plane-policy.json"));
const projectConfig = loadCareConfig(root);
const featureById = new Map(registry.features.map((feature) => [feature.featureId, feature]));
const featureByCode = new Map(registry.features.map((feature) => [feature.featureCode, feature]));
const checkpoints = loadCheckpoints();

if (command === "feature") {
  runExactFeature();
} else {
  runPlanner(command);
}

function runPlanner(mode) {
  if (!new Set(["status", "next"]).has(mode)) fail(`Unknown command ${mode}`);
  const project = args.project ? resolveProject(projectConfig, args.project) : null;
  if (args.project && !project) fail(`Unknown Project-Code ${args.project}`);

  let careRecords = [];
  let careTransport = args.offline ? "OFFLINE" : "PASS";
  try {
    careRecords = listCare({ root, offline: args.offline });
  } catch (error) {
    careTransport = `UNAVAILABLE: ${error.message}`;
  }
  const careByFeature = new Map();
  for (const record of careRecords) {
    if (!careByFeature.has(record.featureCode)) careByFeature.set(record.featureCode, record);
  }

  let rows = registry.features.map((feature) => derivePlannerRow({
    feature,
    featureById,
    checkpoint: checkpoints.get(feature.featureId) ?? null,
    careRecord: careByFeature.get(feature.featureCode) ?? null,
    project,
    policy,
  }));

  if (args.domain) rows = rows.filter((row) => row.domain === args.domain);
  if (mode === "next") {
    rows.sort((a, b) => b.score - a.score || a.featureCode.localeCompare(b.featureCode));
    rows = rows.slice(0, args.limit);
  } else {
    rows.sort((a, b) => a.domain.localeCompare(b.domain) || a.featureCode.localeCompare(b.featureCode));
  }

  const report = {
    schemaVersion: 1,
    command: mode,
    generatedAt: new Date().toISOString(),
    plannerAuthority: "LEGACY_ADVISORY_ONLY",
    exactExecutionAuthority: "JIRA_JOB_DIRECTIVES",
    project: project ? { projectCode: project.projectCode, projectName: project.projectName, homeDomain: project.homeDomain } : null,
    careTransport,
    rows,
  };
  output(report);
}

function runExactFeature() {
  if (!args.feature) fail("feature requires --feature <Feature-Code|featureId>");
  const feature = featureByCode.get(args.feature.toUpperCase()) ?? featureById.get(args.feature);
  if (!feature) fail(`Unknown feature ${args.feature}`);
  const project = args.project ? resolveProject(projectConfig, args.project) : null;
  if (args.project && !project) fail(`Unknown Project-Code ${args.project}`);
  const worktree = resolve(args.worktree ?? root);
  const entryArgs = [join(root, "scripts/delivery-entry.mjs"), "--feature", feature.featureCode, "--worktree", worktree, "--json"];
  if (project) entryArgs.push("--project", project.projectCode);
  if (args.offline) entryArgs.push("--offline");
  if (args.noFetch) entryArgs.push("--no-fetch");

  let entry = null;
  let inspectionError = null;
  try {
    entry = JSON.parse(execFileSync(process.execPath, entryArgs, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  } catch (error) {
    inspectionError = error?.stderr?.toString()?.trim() || error.message;
  }
  output({
    schemaVersion: 2,
    command: "feature",
    generatedAt: new Date().toISOString(),
    featureCode: feature.featureCode,
    featureId: feature.featureId,
    worktree,
    semanticAuthority: "JIRA_JOB_DIRECTIVES",
    observation: normalizeExactEntry(entry),
    legacyEntryFacts: entry,
    inspectionError,
  });
}

function loadCheckpoints() {
  const directory = join(root, "docs/features/delivery");
  const result = new Map();
  if (!existsSync(directory)) return result;
  for (const name of readdirSync(directory).filter((name) => name.endsWith(".json"))) {
    const checkpoint = readJson(join(directory, name));
    result.set(checkpoint.featureId, checkpoint);
  }
  return result;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function output(value) {
  if (args.json) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  if (value.command === "feature") {
    console.log(`PINO CONTROL PLANE — ${value.featureCode}`);
    console.log(`Semantic authority: ${value.semanticAuthority}`);
    console.log(`Observation: ${value.observation.decision} — ${value.observation.reason}`);
    if (value.legacyEntryFacts) {
      console.log(`Drift observation: ${value.legacyEntryFacts.drift.level} / ${value.legacyEntryFacts.drift.action}`);
      console.log(`Care observation: ${value.legacyEntryFacts.care.materialEditGuard}`);
    } else {
      console.log(`Legacy fact inspection unavailable: ${value.inspectionError ?? "unknown"}`);
    }
    return;
  }
  console.log(`PINO CONTROL PLANE — ${value.command.toUpperCase()}`);
  console.log(`Authority: ${value.plannerAuthority}; exact execution: ${value.exactExecutionAuthority}`);
  console.log(`Care transport: ${value.careTransport}`);
  for (const row of value.rows) {
    const blockers = row.blockers.length ? ` [${row.blockers.join(",")}]` : "";
    console.log(`${String(row.score).padStart(4)} ${row.featureCode.padEnd(14)} ${row.nextAction}${blockers}`);
  }
}

function parseArgs(values) {
  const parsed = { command: null, json: false, offline: false, noFetch: false, project: null, feature: null, worktree: null, domain: null, limit: 10 };
  let index = 0;
  if (values[0] && !values[0].startsWith("--")) {
    parsed.command = values[0];
    index = 1;
  }
  for (; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--json") parsed.json = true;
    else if (value === "--offline") parsed.offline = true;
    else if (value === "--no-fetch") parsed.noFetch = true;
    else if (["--project", "--feature", "--worktree", "--domain", "--limit"].includes(value)) {
      const next = values[++index];
      if (!next) fail(`${value} requires a value`);
      if (value === "--limit") parsed.limit = Math.max(1, Math.min(100, Number(next) || 10));
      else parsed[value.slice(2)] = value === "--domain" ? next.toUpperCase() : next;
    } else fail(`Unknown argument ${value}`);
  }
  return parsed;
}

function fail(message) {
  console.error(`PINO control plane blocked: ${message}`);
  process.exit(2);
}
