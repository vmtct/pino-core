import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyDrift,
  compareContractEpochSnapshot,
  contractEpochSnapshot,
  escalateForEpochDrift,
  loadDriftProtocol,
} from "./lib/drift-protocol.mjs";
import { resolveAllowedMode, resolveImplementationAuthority } from "./lib/delivery-entry-policy.mjs";
import { selectReconciledCheckpoint } from "./lib/delivery-checkpoint-overlay.mjs";
import { inspectCare } from "./slice-care-lib.mjs";

const coreRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const worktree = resolve(args.worktree ?? coreRoot);
const registry = JSON.parse(readFileSync(join(coreRoot, "docs/features/feature-registry.json"), "utf8"));
const retiredRegistry = JSON.parse(readFileSync(join(coreRoot, "docs/features/retired-feature-registry.json"), "utf8"));
const deliveryDir = join(coreRoot, "docs/features/delivery");
const driftProtocol = loadDriftProtocol(coreRoot);
const features = registry.features ?? [];
const byId = new Map(features.map((feature) => [feature.featureId, feature]));
const byCode = new Map(features.map((feature) => [feature.featureCode, feature]));
const retiredFeatures = retiredRegistry.retiredFeatures ?? [];
const retiredById = new Map(retiredFeatures.map((feature) => [feature.featureId, feature]));
const retiredByCode = new Map(retiredFeatures.map((feature) => [feature.featureCode, feature]));

function git(parts, { optional = false } = {}) {
  try {
    return execFileSync("git", ["-C", worktree, ...parts], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    if (optional) return null;
    const detail = error?.stderr?.toString()?.trim() || error.message;
    throw new Error(`git ${parts.join(" ")} failed: ${detail}`);
  }
}

if (!existsSync(join(worktree, ".git")) && !git(["rev-parse", "--git-dir"], { optional: true })) {
  fail(`Not a Git worktree: ${worktree}`);
}

const repoName = detectRepoName(git(["remote", "get-url", "origin"], { optional: true })) ?? "unknown";
const branch = git(["branch", "--show-current"], { optional: true }) || "DETACHED";
const headSha = git(["rev-parse", "HEAD"]);
const dirtyEntries = (git(["status", "--porcelain"], { optional: true }) || "").split(/\r?\n/).filter(Boolean);
const dirtyPaths = [
  ...splitPaths(git(["diff", "HEAD", "--name-only"], { optional: true })),
  ...splitPaths(git(["ls-files", "--others", "--exclude-standard"], { optional: true })),
];
let fetchState = "SKIPPED";
if (!args.noFetch && !args.offline) {
  try {
    git(["fetch", "origin", "main", "--quiet"]);
    fetchState = "PASS";
  } catch (error) {
    fetchState = `FAIL: ${error.message}`;
  }
}

const remoteMainSha = args.offline ? resolveLocalMain() : resolveRemoteMain();
let behindMain = null;
let aheadMain = null;
if (remoteMainSha && git(["cat-file", "-e", `${remoteMainSha}^{commit}`], { optional: true }) !== null) {
  const counts = git(["rev-list", "--left-right", "--count", `${remoteMainSha}...${headSha}`], { optional: true });
  if (counts) {
    const [behind, ahead] = counts.split(/\s+/).map(Number);
    behindMain = behind;
    aheadMain = ahead;
  }
}

const checkpoints = loadCheckpoints();
const feature = resolveFeature({ explicit: args.feature, domain: args.domain, branch, repoName, checkpoints });
if (!feature) {
  const candidates = candidateFeatures(args.domain, checkpoints);
  fail(`Unable to resolve one canonical feature from branch '${branch}'. Use --feature <featureCode|featureId>.${candidates.length ? ` Candidates: ${candidates.join(", ")}` : ""}`);
}

const projectCode = (args.project ?? process.env.PINO_PROJECT_CODE ?? "").toUpperCase() || null;
const care = inspectCare({ root: coreRoot, feature, projectCode, offline: args.offline });

const dependencyDomains = [...new Set((feature.dependencies ?? [])
  .map((dependency) => byId.get(dependency.featureId)?.domain)
  .filter((domain) => domain && (feature.domain === "PLATFORM" || domain !== "PLATFORM")))];
const mergeBaseSha = remoteMainSha
  ? git(["merge-base", headSha, remoteMainSha], { optional: true })
  : null;
const incomingPaths = mergeBaseSha && remoteMainSha
  ? splitPaths(git(["diff", "--name-only", `${mergeBaseSha}..${remoteMainSha}`], { optional: true }))
  : [];
const localPaths = [
  ...(mergeBaseSha
    ? splitPaths(git(["diff", "--name-only", `${mergeBaseSha}..${headSha}`], { optional: true }))
    : []),
  ...dirtyPaths,
];

const canonicalCheckpoint = checkpoints.get(feature.featureId) ?? null;
const candidateCheckpointPath = join(worktree, "docs/features/delivery", `${feature.featureId}.json`);
const candidateCheckpoint = args.candidateCheckpointReconcile && existsSync(candidateCheckpointPath)
  ? JSON.parse(readFileSync(candidateCheckpointPath, "utf8"))
  : null;
let checkpoint = canonicalCheckpoint;
let checkpointOverlayApplied = false;
if (args.candidateCheckpointReconcile && candidateCheckpoint) {
  try {
    const checkpointPath = `docs/features/delivery/${feature.featureId}.json`;
    const repositoryOverride = validateCandidateCheckpointRepository({
      canonicalCheckpoint,
      candidateCheckpoint,
      repoName,
      branch,
      headSha,
      remoteMainSha,
      mergeBaseSha,
      checkpointPath,
    });
    const additionalEvidence = validateCandidateCheckpointEvidence({
      canonicalCheckpoint,
      candidateCheckpoint,
      repoName,
      repositoryOverride,
    });
    const selected = selectReconciledCheckpoint({
      canonicalCheckpoint,
      candidateCheckpoint,
      currentEpochs: contractEpochSnapshot(driftProtocol.epochs),
      repoName,
      repositoryOverride,
      additionalEvidence,
    });
    checkpoint = selected.checkpoint;
    checkpointOverlayApplied = selected.applied;
  } catch (error) {
    fail(`Candidate checkpoint reconciliation rejected: ${error.message}`);
  }
}
const checkpointRepo = checkpoint?.repositories?.[repoName] ?? null;
const checkpointMainDrift = Boolean(checkpointRepo?.mainSha && remoteMainSha && checkpointRepo.mainSha !== remoteMainSha);
const checkpointHeadDrift = Boolean(checkpointRepo?.headSha && checkpointRepo.headSha !== headSha);
const checkpointHeadDiverged = Boolean(
  checkpointHeadDrift &&
  checkpointRepo?.headSha &&
  git(["cat-file", "-e", `${checkpointRepo.headSha}^{commit}`], { optional: true }) !== null &&
  git(["merge-base", "--is-ancestor", checkpointRepo.headSha, headSha], { optional: true }) === null
);
let drift = !remoteMainSha
  ? remoteUnavailableDrift()
  : mergeBaseSha
    ? classifyDrift({
        repoName,
        incomingPaths,
        localPaths,
        featureDomain: feature.domain,
        dependencyDomains,
        protocol: driftProtocol,
      })
    : unrelatedHistoryDrift();
const epochDrift = compareContractEpochSnapshot(
  checkpoint?.contractEpochs,
  driftProtocol.epochs,
  [feature.domain, ...dependencyDomains],
);
drift = escalateForEpochDrift(drift, epochDrift);
const dependencyDrift = compareDependencySnapshot(checkpoint, feature);
drift = escalateEntryDrift(drift, {
  checkpointHeadDiverged,
  dependencyDrift,
});
const delivery = checkpoint?.delivery ?? {};
const staleEvidence = findStaleEvidence(checkpoint, repoName, headSha);
const firstUnprovenGate = findFirstUnprovenGate(delivery, staleEvidence);
const migrationHead = detectMigrationHead(worktree);
const allowedMode = resolveAllowedMode(feature.readinessStatus);
const implementationAuthority = resolveImplementationAuthority(feature, allowedMode, { care, drift, staleEvidence });
const report = {
  intent: "CONTINUATION_OR_BUILD_ENTRY",
  featureCode: feature.featureCode,
  featureId: feature.featureId,
  domain: feature.domain,
  registry: {
    specStatus: feature.specStatus,
    featureKind: feature.featureKind ?? null,
    implementationStatus: feature.implementationStatus,
    readinessStatus: feature.readinessStatus,
    handoffStatus: feature.handoffStatus,
  },
  repository: {
    name: repoName,
    worktree,
    branch,
    headSha,
    remoteMainSha,
    mergeBaseSha,
    fetchState,
    behindMain,
    aheadMain,
    dirty: dirtyEntries.length > 0,
    dirtyEntryCount: dirtyEntries.length,
    migrationHead,
  },
  checkpoint: checkpoint ? {
    present: true,
    stage: checkpoint.stage,
    nextGate: checkpoint.nextGate,
    checkpointMainDrift,
    checkpointHeadDrift,
    checkpointHeadDiverged,
    dependencyDrift,
    epochDrift,
    staleEvidence,
    overlayApplied: checkpointOverlayApplied,
  } : { present: false },
  dependencies: (feature.dependencies ?? []).map((dependency) => {
    const current = byId.get(dependency.featureId);
    return { featureId: dependency.featureId, featureCode: current?.featureCode ?? null, readinessStatus: current?.readinessStatus ?? "UNKNOWN", requiredRuntimeState: dependency.requiredRuntimeState ?? null };
  }),
  care,
  drift,
  allowedMode,
  implementationAuthority,
  firstUnprovenGate,
  needsReconcile: ["AGENT_RECONCILE", "HUMAN_REVIEW"].includes(drift.action) || staleEvidence.length > 0 || care.materialEditGuard !== "PASS" || implementationAuthority.status === "BLOCKED",
};

if (args.initCheckpoint && !checkpoint) initializeCheckpoint(feature, report);
if (args.json) console.log(JSON.stringify(report, null, 2));
else printReport(report);
function resolveFeature({ explicit, domain, branch, repoName, checkpoints }) {
  if (explicit) {
    const exact = byCode.get(explicit.toUpperCase()) ?? byId.get(explicit);
    if (!exact) {
      const retired = retiredByCode.get(explicit.toUpperCase()) ?? retiredById.get(explicit);
      if (retired) fail(`Feature ${retired.featureCode} is RETIRED; use active successor(s): ${retired.successorFeatureIds.map((id) => byId.get(id)?.featureCode ?? id).join(", ")}`);
      fail(`Unknown feature '${explicit}'`);
    }
    if (domain && exact.domain !== domain.toUpperCase()) fail(`Feature ${exact.featureCode} belongs to ${exact.domain}, not ${domain}`);
    return exact;
  }

  const upperBranch = branch.toUpperCase();
  const retiredBranchMatches = retiredFeatures.filter((candidate) => upperBranch.includes(candidate.featureCode.toUpperCase()) || branch.toLowerCase().includes(candidate.featureId.toLowerCase()));
  if (retiredBranchMatches.length === 1) {
    const retired = retiredBranchMatches[0];
    fail(`Branch '${branch}' targets retired feature ${retired.featureCode}; use active successor(s): ${retired.successorFeatureIds.map((id) => byId.get(id)?.featureCode ?? id).join(", ")}`);
  }
  const codeMatches = features.filter((candidate) => upperBranch.includes(candidate.featureCode.toUpperCase()));
  if (codeMatches.length === 1) return codeMatches[0];
  if (codeMatches.length > 1) fail(`Branch '${branch}' matches multiple feature codes: ${codeMatches.map((f) => f.featureCode).join(", ")}`);

  const idMatches = features.filter((candidate) => branch.toLowerCase().includes(candidate.featureId.toLowerCase()));
  if (idMatches.length === 1) return idMatches[0];

  const checkpointMatches = [...checkpoints.values()].filter((item) => item.repositories?.[repoName]?.branch === branch).map((item) => byId.get(item.featureId)).filter(Boolean);
  if (checkpointMatches.length === 1) return checkpointMatches[0];

  if (domain) {
    const active = checkpointMatches.filter((candidate) => candidate.domain === domain.toUpperCase());
    if (active.length === 1) return active[0];
  }
  return null;
}

function candidateFeatures(domain, checkpoints) {
  const domainValue = domain?.toUpperCase();
  const persisted = [...checkpoints.values()].map((item) => byId.get(item.featureId)).filter(Boolean).filter((feature) => !domainValue || feature.domain === domainValue);
  if (persisted.length) return persisted.map((feature) => `${feature.featureCode} (${feature.featureId})`);
  return features.filter((feature) => !domainValue || feature.domain === domainValue).filter((feature) => ["IMPLEMENTING", "READY_FOR_IMPLEMENTATION", "LOCAL_INTEGRATED"].includes(feature.readinessStatus)).map((feature) => `${feature.featureCode} (${feature.featureId})`).slice(0, 12);
}
function loadCheckpoints() {
  const result = new Map();
  if (!existsSync(deliveryDir)) return result;
  for (const name of readdirSync(deliveryDir).filter((entry) => entry.endsWith(".json"))) {
    const value = JSON.parse(readFileSync(join(deliveryDir, name), "utf8"));
    result.set(value.featureId, value);
  }
  return result;
}

function validateCandidateCheckpointRepository({ canonicalCheckpoint, candidateCheckpoint, repoName, branch, headSha, remoteMainSha, mergeBaseSha, checkpointPath }) {
  const canonicalRepo = canonicalCheckpoint?.repositories?.[repoName] ?? null;
  const candidateRepo = candidateCheckpoint?.repositories?.[repoName] ?? null;
  if (!canonicalRepo || !candidateRepo || JSON.stringify(canonicalRepo) === JSON.stringify(candidateRepo)) return null;
  if (candidateRepo.branch !== branch) throw new Error('candidate checkpoint branch binding does not match the reviewed branch');
  if (candidateRepo.mainSha !== remoteMainSha || candidateRepo.baseMainSha !== mergeBaseSha) {
    throw new Error('candidate checkpoint main/base binding does not match canonical Git state');
  }
  const sourceSha = candidateRepo.headSha;
  if (!/^[0-9a-f]{40}$/.test(sourceSha ?? '')) throw new Error('candidate checkpoint headSha is not an immutable commit');
  if (git(['cat-file', '-e', `${sourceSha}^{commit}`], { optional: true }) === null) throw new Error('candidate checkpoint headSha is missing locally');
  if (git(['merge-base', '--is-ancestor', sourceSha, headSha], { optional: true }) === null) throw new Error('candidate checkpoint headSha is not an ancestor of reviewed HEAD');
  const nonCheckpointChanges = git(['diff', '--name-only', `${sourceSha}..${headSha}`, '--', '.', `:(exclude)${checkpointPath}`], { optional: true });
  if (nonCheckpointChanges) throw new Error('reviewed HEAD changed material source after the checkpoint evidence SHA');
  return candidateRepo;
}

function validateCandidateCheckpointEvidence({ canonicalCheckpoint, candidateCheckpoint, repoName, repositoryOverride }) {
  const canonicalCount = canonicalCheckpoint?.evidence?.length ?? 0;
  const candidateEvidence = candidateCheckpoint?.evidence ?? [];
  if (candidateEvidence.length < canonicalCount) throw new Error('candidate checkpoint removed canonical evidence');
  const added = candidateEvidence.slice(canonicalCount);
  if (added.length === 0) return [];
  if (!repositoryOverride) throw new Error('candidate checkpoint appended evidence without a reconciled repository binding');
  if (added.length > 1) throw new Error('candidate checkpoint may append at most one reconciliation evidence record');
  const [item] = added;
  if (item.repo !== repoName || item.sourceSha !== repositoryOverride.headSha) throw new Error('candidate checkpoint evidence is not bound to reconciled repo/head');
  if (item.historicalSourceSha) throw new Error('new reconciliation evidence must use sourceSha, not historicalSourceSha');
  for (const key of ['gate', 'type', 'ref']) if (!String(item[key] ?? '').trim()) throw new Error(`candidate checkpoint evidence is missing ${key}`);
  return added;
}

function compareDependencySnapshot(checkpoint, feature) {
  if (!checkpoint?.dependencyReadiness) return [];
  const drift = [];
  for (const dependency of feature.dependencies ?? []) {
    const current = byId.get(dependency.featureId)?.readinessStatus ?? "UNKNOWN";
    const recorded = checkpoint.dependencyReadiness[dependency.featureId];
    if (recorded && recorded !== current) drift.push({ featureId: dependency.featureId, recorded, current });
  }
  return drift;
}

function findFirstUnprovenGate(delivery, staleEvidence) {
  const staleGates = new Set(staleEvidence.map((item) => item.gate));
  const order = ["local", "main", "staging", "stagingE2E", "production", "productionE2E"];
  for (const gate of order) {
    const status = staleGates.has(gate) ? "STALE" : (delivery[gate] ?? "UNKNOWN");
    if (!["PASS", "NOT_REQUIRED"].includes(status)) return { gate, status };
  }
  return { gate: "CLOSED", status: "PASS" };
}

function findStaleEvidence(checkpoint, repoName, currentHead) {
  const stale = [];
  for (const evidence of checkpoint?.evidence ?? []) {
    if (!evidence?.sourceSha || (evidence.repo && evidence.repo !== repoName)) continue;
    const exists = git(["cat-file", "-e", `${evidence.sourceSha}^{commit}`], { optional: true }) !== null;
    if (!exists) {
      stale.push({ gate: evidence.gate, reason: "SOURCE_SHA_MISSING", sourceSha: evidence.sourceSha });
      continue;
    }
    const changed = git(["diff", "--name-only", `${evidence.sourceSha}..${currentHead}`, "--", ".", ":(exclude)docs/features/delivery/**"], { optional: true });
    if (changed) stale.push({ gate: evidence.gate, reason: "SOURCE_CHANGED", sourceSha: evidence.sourceSha, changedFiles: changed.split(/\r?\n/).filter(Boolean) });
  }
  return stale;
}

function resolveLocalMain() {
  const local = git(["rev-parse", "origin/main"], { optional: true }) ?? git(["rev-parse", "main"], { optional: true });
  return /^[0-9a-f]{40}$/.test(local ?? "") ? local : null;
}

function resolveRemoteMain() {
  const remote = git(["ls-remote", "origin", "refs/heads/main"], { optional: true });
  const sha = remote?.split(/\s+/)[0];
  return /^[0-9a-f]{40}$/.test(sha ?? "") ? sha : null;
}

function detectRepoName(remote) {
  if (!remote) return null;
  const match = remote.replace(/\.git$/, "").match(/([^/:]+)$/);
  return match?.[1] ?? null;
}

function detectMigrationHead(target) {
  const directory = join(target, "migrations");
  if (!existsSync(directory)) return null;
  const files = readdirSync(directory).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  return files.at(-1) ?? null;
}

function initializeCheckpoint(feature, report) {
  const path = join(deliveryDir, `${feature.featureId}.json`);
  if (existsSync(path)) fail(`Checkpoint already exists: ${path}`);
  const dependencyReadiness = Object.fromEntries((feature.dependencies ?? []).map((dependency) => [dependency.featureId, byId.get(dependency.featureId)?.readinessStatus ?? "UNKNOWN"]));
  const value = {
    schemaVersion: 1,
    featureCode: feature.featureCode,
    featureId: feature.featureId,
    domain: feature.domain,
    stage: "ENTRY_RECONCILE",
    repositories: {
      [report.repository.name]: {
        branch: report.repository.branch,
        headSha: report.repository.headSha,
        mainSha: report.repository.remoteMainSha,
        baseMainSha: report.repository.remoteMainSha,
      },
    },
    contractEpochs: contractEpochSnapshot(driftProtocol.epochs),
    dependencyReadiness,
    delivery: { local: "UNKNOWN", main: "UNKNOWN", staging: "UNKNOWN", stagingE2E: "UNKNOWN", production: "UNKNOWN", productionE2E: "UNKNOWN" },
    evidence: [],
    nextGate: "LOCAL",
  };
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
  console.error(`Initialized ${path}`);
}
function printReport(report) {
  const line = (label, value) => console.log(`${label.padEnd(22)} ${value ?? "UNKNOWN"}`);
  console.log("PINO DELIVERY ENTRY GATE\n");
  line("Feature", `${report.featureCode} (${report.featureId})`);
  line("Domain", report.domain);
  line("Registry", `${report.registry.specStatus} / ${report.registry.implementationStatus} / ${report.registry.readinessStatus}`);
  line("Repository", report.repository.name);
  line("Branch", report.repository.branch);
  line("HEAD", report.repository.headSha);
  line("Remote main", report.repository.remoteMainSha);
  line("Merge base", report.repository.mergeBaseSha);
  line("Behind / ahead", `${report.repository.behindMain ?? "?"} / ${report.repository.aheadMain ?? "?"}`);
  line("Dirty", report.repository.dirty ? `YES (${report.repository.dirtyEntryCount})` : "NO");
  line("Migration head", report.repository.migrationHead);
  line("Checkpoint", report.checkpoint.present ? `${report.checkpoint.stage} -> ${report.checkpoint.nextGate}` : "NONE");
  line("Care owner", report.care.owner ? `${report.care.owner.projectCode} — ${report.care.owner.projectName}` : "NONE");
  line("Care relation", report.care.relation);
  line("Care branch / PR", report.care.owner ? `${report.care.owner.branch ?? "n/a"} / ${report.care.owner.prNumber ?? "n/a"}` : "n/a");
  line("Material edit guard", report.care.materialEditGuard);
  line("Implementation authority", `${report.implementationAuthority.status} — ${report.implementationAuthority.reason}`);
  line("Drift", `${report.drift.level} / ${report.drift.action}`);
  line("Needs reconcile", report.needsReconcile ? "YES" : "NO");
  line("Allowed mode", report.allowedMode);
  line("First unproven gate", `${report.firstUnprovenGate.gate} (${report.firstUnprovenGate.status})`);
  for (const reason of report.drift.reasons ?? []) console.log(`DRIFT ${report.drift.level}: ${reason}`);
  if (report.checkpoint.present && report.checkpoint.checkpointMainDrift) console.log("BASELINE: checkpoint main SHA differs from current remote main.");
  if (report.checkpoint.present && report.checkpoint.checkpointHeadDrift) console.log("DRIFT: checkpoint HEAD differs from current worktree HEAD.");
  for (const item of report.checkpoint.dependencyDrift ?? []) console.log(`DRIFT: dependency ${item.featureId} readiness ${item.recorded} -> ${item.current}`);
  for (const item of report.checkpoint.epochDrift ?? []) console.log(`DRIFT: contract ${item.contractId} epoch ${item.recorded} -> ${item.current}`);
  for (const stale of report.checkpoint.staleEvidence ?? []) console.log(`STALE: ${stale.gate} evidence ${stale.sourceSha} (${stale.reason})`);
}

function escalateEntryDrift(current, { checkpointHeadDiverged, dependencyDrift }) {
  if (current.level === "DESTRUCTIVE") return current;
  const reasons = [...(current.reasons ?? [])];
  let shouldEscalate = false;
  if (checkpointHeadDiverged) {
    shouldEscalate = true;
    reasons.push("persisted checkpoint HEAD is not an ancestor of the current slice HEAD");
  }
  if (dependencyDrift?.length) {
    shouldEscalate = true;
    reasons.push("canonical dependency readiness changed since the persisted checkpoint");
  }
  if (!shouldEscalate || current.level === "CONTRACT") return { ...current, reasons };
  return {
    ...current,
    level: "CONTRACT",
    action: "AGENT_RECONCILE",
    reasons,
  };
}

function splitPaths(value) {
  return String(value ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function remoteUnavailableDrift() {
  return {
    level: "DESTRUCTIVE",
    action: "HUMAN_REVIEW",
    reasons: ["canonical remote main cannot be resolved; drift safety is unknown"],
    incomingPathCount: 0,
    localPathCount: 0,
    incomingContracts: [],
    localContracts: [],
    relevantIncomingContracts: [],
    contractCollisions: [],
    relevantOwnedPaths: [],
    sharedIncomingPaths: [],
    exactFileOverlaps: [],
    destructiveCollisions: [],
  };
}

function unrelatedHistoryDrift() {
  return {
    level: "DESTRUCTIVE",
    action: "HUMAN_REVIEW",
    reasons: ["canonical main and current slice do not have a resolvable merge base"],
    incomingPathCount: 0,
    localPathCount: 0,
    incomingContracts: [],
    localContracts: [],
    relevantIncomingContracts: [],
    contractCollisions: [],
    relevantOwnedPaths: [],
    sharedIncomingPaths: [],
    exactFileOverlaps: [],
    destructiveCollisions: [],
  };
}

function parseArgs(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
if (value === "--json") parsed.json = true;
    else if (value === "--offline") parsed.offline = true;
    else if (value === "--no-fetch") parsed.noFetch = true;
    else if (value === "--init-checkpoint") parsed.initCheckpoint = true;
    else if (value === "--candidate-checkpoint-reconcile") parsed.candidateCheckpointReconcile = true;
    else if (["--feature", "--domain", "--worktree", "--project"].includes(value)) parsed[value.slice(2)] = values[++index];
    else fail(`Unknown argument ${value}`);
  }
  return parsed;
}

function fail(message) {
  console.error(`PINO delivery entry blocked: ${message}`);
  process.exit(2);
}
