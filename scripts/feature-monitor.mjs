import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { derivePlannerRow } from "./lib/control-plane.mjs";
import { resolveReleasePlan } from "./lib/release-risk.mjs";
import { listCare, loadCareConfig } from "./slice-care-lib.mjs";
import {
  buildActivity,
  extractCanonicalUseCase,
  monitorAttentionReasons,
  normalizeRepo,
  packetPhase,
  selectPlanningProject,
  summarizeCiEvidence,
  summarizeReleaseEvidence,
  summarizeRows,
} from "./feature-monitor-lib.mjs";

const execFileAsync = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const staticRoot = join(root, "tools/feature-monitor");
const args = parseArgs(process.argv.slice(2));
const CACHE_MS = 15_000;
let cache = null;
let refreshInFlight = null;

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (request.method !== "GET") return sendJson(response, 405, { error: "METHOD_NOT_ALLOWED" });

  if (url.pathname === "/api/status") {
    try {
      const force = url.searchParams.get("refresh") === "1";
      const snapshot = await getSnapshot(force);
      return sendJson(response, 200, snapshot, { "Cache-Control": "no-store" });
    } catch (error) {
      return sendJson(response, 503, { error: "MONITOR_UNAVAILABLE", message: error.message }, { "Cache-Control": "no-store" });
    }
  }

  const asset = staticAsset(url.pathname);
  if (!asset) return sendText(response, 404, "Not found", "text/plain; charset=utf-8");
  return sendText(response, 200, readFileSync(asset.path), asset.type, securityHeaders());
});

server.listen(args.port, args.host, () => {
  console.log("PINO Slice Monitor — local read-only engineering view");
  console.log(`Local: http://127.0.0.1:${args.port}`);
  if (args.host === "0.0.0.0") {
    for (const address of lanAddresses()) console.log(`LAN:   http://${address}:${args.port}`);
  }
  console.log("Authority: advisory visualization only; Jira Job + Directives define migrated execution authority, while legacy PLT-ENTRY/CARE data is facts-only.");
  console.log(`GitHub evidence: ${args.offline ? "offline/cache only" : "live when gh is available"}`);
});

async function getSnapshot(force) {
  const fresh = cache && Date.now() - cache.loadedAt < CACHE_MS;
  if (!force && fresh) return { ...cache.snapshot, cacheAgeMs: Date.now() - cache.loadedAt };
  if (!refreshInFlight) {
    refreshInFlight = buildSnapshot()
      .then((snapshot) => {
        cache = { loadedAt: Date.now(), snapshot };
        return snapshot;
      })
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

async function buildSnapshot() {
  const registry = readJson(join(root, "docs/features/feature-registry.json"));
  const policy = readJson(join(root, ".pino/control-plane-policy.json"));
  const releaseRiskPolicy = readJson(join(root, "docs/release-risk-policy.json"));
  const projectConfig = loadCareConfig(root);
  const featureById = new Map(registry.features.map((feature) => [feature.featureId, feature]));
  const checkpoints = loadCheckpoints();
  const warnings = [];

  let careRecords = [];
  let careTransport = args.offline ? "OFFLINE" : "LIVE";
  try {
    careRecords = listCare({ root, offline: args.offline });
  } catch (error) {
    warnings.push(`Live care unavailable: ${error.message}`);
    careTransport = "UNAVAILABLE";
    if (!args.offline) {
      try {
        careRecords = listCare({ root, offline: true });
        careTransport = "CACHED";
      } catch (offlineError) {
        warnings.push(`Cached care unavailable: ${offlineError.message}`);
      }
    }
  }

  const careByFeature = new Map();
  for (const record of careRecords) {
    if (!careByFeature.has(record.featureCode)) careByFeature.set(record.featureCode, record);
  }

  const prRefs = [];
  const addPrRef = (repoValue, prNumberValue) => {
    const repo = normalizeRepo(repoValue);
    const prNumber = Number(prNumberValue);
    if (!repo || !Number.isInteger(prNumber) || prNumber <= 0) return;
    const key = `${repo}#${prNumber}`;
    if (!prRefs.some((item) => item.key === key)) prRefs.push({ key, repo, prNumber });
  };
  for (const record of careByFeature.values()) addPrRef(record.repo, record.prNumber);
  for (const checkpoint of checkpoints.values()) {
    for (const packet of Object.values(checkpoint.packets ?? {})) addPrRef(packet?.repo, packet?.prNumber);
  }

  const prEvidenceByKey = new Map();
  let githubFailures = 0;
  if (!args.offline) {
    const evidence = await mapLimit(prRefs, 4, async (ref) => {
      try {
        return { key: ref.key, value: await fetchPrEvidence(ref.repo, ref.prNumber) };
      } catch (error) {
        githubFailures += 1;
        warnings.push(`${ref.key}: ${error.message}`);
        return { key: ref.key, value: { repo: ref.repo, number: ref.prNumber, state: "unknown", ci: { state: "UNKNOWN", total: 0, passed: 0, pending: 0, failed: 0 } } };
      }
    });
    for (const item of evidence) prEvidenceByKey.set(item.key, item.value);
  }

  const rows = registry.features.map((feature) => {
    const recordedCare = careByFeature.get(feature.featureCode) ?? null;
    const project = selectPlanningProject({ feature, careRecord: recordedCare, projectConfig });
    const plannerRow = derivePlannerRow({
      feature,
      featureById,
      checkpoint: checkpoints.get(feature.featureId) ?? null,
      careRecord: recordedCare,
      project,
      policy,
    });
    const repo = normalizeRepo(recordedCare?.repo);
    const prKey = repo && recordedCare?.prNumber ? `${repo}#${recordedCare.prNumber}` : null;
    const pr = prKey ? prEvidenceByKey.get(prKey) ?? null : null;
    const checkpoint = checkpoints.get(feature.featureId) ?? null;
    const packetPrs = Object.values(checkpoint?.packets ?? {}).filter((packet) => packet?.repo && packet?.prNumber).map((packet) => {
      const packetRepo = normalizeRepo(packet.repo);
      const packetNumber = Number(packet.prNumber);
      const live = prEvidenceByKey.get(`${packetRepo}#${packetNumber}`) ?? null;
      return {
        phase: packetPhase(packet.code),
        code: packet.code ?? null,
        surface: packet.surface ?? null,
        packetStatus: packet.status ?? null,
        mergeState: packet.mergeState ?? null,
        candidateSha: packet.candidateSha ?? null,
        mergeSha: packet.mergeSha ?? null,
        repo: packetRepo,
        number: packetNumber,
        ...(live ?? {
          state: packet.mergeState === "MERGED" ? "closed" : "unknown",
          merged: packet.mergeState === "MERGED",
          mergedAt: null,
          url: `https://github.com/${packetRepo}/pull/${packetNumber}`,
          ci: { state: "UNKNOWN", total: 0, passed: 0, pending: 0, failed: 0 },
        }),
      };
    });
    const releasePlan = resolveReleasePlan(feature, releaseRiskPolicy);
    const releaseEvidence = summarizeReleaseEvidence({ feature, releasePlan, checkpoint, pr });
    const row = {
      ...plannerRow,
      project: project ? { projectCode: project.projectCode, projectName: project.projectName, homeDomain: project.homeDomain } : null,
      recordedCare: recordedCare ? compactCare(recordedCare) : null,
      pr,
      release: { ...releasePlan, evidence: releaseEvidence },
      packetPrs,
      useCase: loadCanonicalUseCase(feature.specPath),
    };
    row.attentionReasons = monitorAttentionReasons(row, row.recordedCare, pr);
    row.activity = buildActivity(row);
    return row;
  }).sort(sortRows);

  const githubTransport = args.offline
    ? "OFFLINE"
    : prRefs.length === 0
      ? "NO_ACTIVE_PRS"
      : githubFailures === 0
        ? "LIVE"
        : githubFailures < prRefs.length
          ? "PARTIAL"
          : "UNAVAILABLE";

  return {
    schemaVersion: 4,
    generatedAt: new Date().toISOString(),
    cacheAgeMs: 0,
    authority: {
      monitor: "ADVISORY_READ_ONLY",
      planner: policy.plannerAuthority,
      exactExecution: policy.exactExecutionAuthority,
      note: "PR and CI are evidence only. This monitor does not authorize implementation, merge, staging, or production release.",
    },
    sourceHealth: { registry: "LOCAL_CANONICAL", care: careTransport, github: githubTransport },
    warnings,
    projects: projectConfig.projects,
    summary: summarizeRows(rows),
    rows,
  };
}

function loadCanonicalUseCase(specPath) {
  if (!specPath) return null;
  const specFile = join(root, specPath);
  if (!existsSync(specFile)) return null;
  try {
    return extractCanonicalUseCase(readFileSync(specFile, "utf8"), specPath);
  } catch {
    return null;
  }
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

async function fetchPrEvidence(repo, prNumber) {
  const pr = await ghJson(["api", `repos/${repo}/pulls/${prNumber}`]);
  const sha = pr?.head?.sha ?? null;
  let statusPayload = null;
  let checkRunsPayload = null;
  if (sha) {
    const [statusResult, checksResult] = await Promise.allSettled([
      ghJson(["api", `repos/${repo}/commits/${sha}/status`]),
      ghJson(["api", `repos/${repo}/commits/${sha}/check-runs`]),
    ]);
    if (statusResult.status === "fulfilled") statusPayload = statusResult.value;
    if (checksResult.status === "fulfilled") checkRunsPayload = checksResult.value;
  }
  return {
    repo,
    number: Number(prNumber),
    state: String(pr?.state ?? "unknown").toLowerCase(),
    merged: Boolean(pr?.merged_at),
    mergedAt: pr?.merged_at ?? null,
    draft: Boolean(pr?.draft),
    url: pr?.html_url ?? `https://github.com/${repo}/pull/${prNumber}`,
    branch: pr?.head?.ref ?? null,
    headSha: sha,
    updatedAt: pr?.updated_at ?? null,
    mergeable: pr?.mergeable ?? null,
    mergeableState: pr?.mergeable_state ?? null,
    ci: summarizeCiEvidence(statusPayload, checkRunsPayload),
  };
}

async function ghJson(commandArgs) {
  const { stdout } = await execFileAsync("gh", commandArgs, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
  });
  return JSON.parse(stdout || "{}");
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

function compactCare(record) {
  return {
    state: record.state ?? null,
    projectCode: record.projectCode ?? null,
    projectName: record.projectName ?? null,
    repo: normalizeRepo(record.repo),
    branch: record.branch ?? null,
    prNumber: record.prNumber ?? null,
    claimedAt: record.claimedAt ?? null,
    lastHeartbeatAt: record.lastHeartbeatAt ?? null,
    leaseHours: record.leaseHours ?? null,
  };
}

function sortRows(a, b) {
  const attention = Number(Boolean(b.attentionReasons?.length)) - Number(Boolean(a.attentionReasons?.length));
  if (attention) return attention;
  const active = Number(Boolean(b.activity?.active)) - Number(Boolean(a.activity?.active));
  if (active) return active;
  return a.domain.localeCompare(b.domain) || a.featureCode.localeCompare(b.featureCode);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function staticAsset(pathname) {
  const assets = {
    "/": ["index.html", "text/html; charset=utf-8"],
    "/index.html": ["index.html", "text/html; charset=utf-8"],
    "/app.js": ["app.js", "text/javascript; charset=utf-8"],
    "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  };
  const item = assets[pathname];
  return item ? { path: join(staticRoot, item[0]), type: item[1] } : null;
}

function securityHeaders() {
  return {
    "Cache-Control": "no-cache",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  };
}

function sendJson(response, status, value, extraHeaders = {}) {
  sendText(response, status, JSON.stringify(value), "application/json; charset=utf-8", { ...securityHeaders(), ...extraHeaders });
}

function sendText(response, status, body, type, headers = {}) {
  response.writeHead(status, { "Content-Type": type, ...headers });
  response.end(body);
}

function lanAddresses() {
  const values = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) values.push(entry.address);
    }
  }
  return [...new Set(values)];
}

function parseArgs(values) {
  const parsed = { host: "127.0.0.1", port: 3010, offline: false };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--lan") parsed.host = "0.0.0.0";
    else if (value === "--offline") parsed.offline = true;
    else if (value === "--host" || value === "--port") {
      const next = values[++index];
      if (!next) fail(`${value} requires a value`);
      if (value === "--port") parsed.port = Number(next);
      else parsed.host = next;
    } else fail(`Unknown argument ${value}`);
  }
  if (!Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535) fail("--port must be 1-65535");
  return parsed;
}

function fail(message) {
  console.error(`PINO slice monitor blocked: ${message}`);
  process.exit(2);
}
