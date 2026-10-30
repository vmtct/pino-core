import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const CARE_MARKER_START = "<!-- PINO_CARE_RECORD_V1";
export const CARE_MARKER_END = "-->";

export function loadCareConfig(root) {
  const path = join(root, "docs/features/care/project-registry.json");
  return JSON.parse(readFileSync(path, "utf8"));
}

export function resolveProject(config, projectCode) {
  if (!projectCode) return null;
  const normalized = projectCode.toUpperCase();
  return config.projects.find((project) => project.projectCode === normalized) ?? null;
}

export function inspectCare({ root, feature, projectCode = null, storePath = null, offline = false, now = new Date() }) {
  const config = loadCareConfig(root);
  const project = resolveProject(config, projectCode);
  if (projectCode && !project) return careFailure("INVALID_PROJECT", `Unknown Project-Code ${projectCode}`, projectCode);

  const source = readCareRecord({ config, featureCode: feature.featureCode, storePath, offline });
  if (source.error) return careFailure(source.status, source.error, projectCode);

  const record = source.record;
  if (!record || record.state !== "ACTIVE") {
    return {
      transportStatus: source.status,
      issueNumber: source.issueNumber ?? null,
      issueUrl: source.issueUrl ?? null,
      status: "UNCLAIMED",
      relation: project ? "AVAILABLE_TO_THIS_PROJECT" : "PROJECT_ID_UNKNOWN",
      owner: null,
      currentProject: project,
      freshnessAt: null,
      leaseHours: config.defaultLeaseHours,
      materialEditGuard: project ? "CLAIM_REQUIRED" : "PROJECT_ID_REQUIRED",
    };
  }

  const evidence = offline || storePath ? {} : collectActivityEvidence(record);
  const freshnessAt = latestIso(record.lastHeartbeatAt, evidence.prUpdatedAt, evidence.branchCommitAt);
  const leaseHours = Number(record.leaseHours || config.defaultLeaseHours);
  const stale = !freshnessAt || now.getTime() - new Date(freshnessAt).getTime() > leaseHours * 3600_000;
  const sameOwner = Boolean(project && record.projectCode === project.projectCode);
  const status = stale ? "STALE" : "ACTIVE";
  const relation = stale ? "STALE_CLAIM" : (sameOwner ? "OWNED_BY_THIS_PROJECT" : project ? "COLLISION" : "OWNED_BY_OTHER_OR_UNKNOWN_PROJECT");
  const materialEditGuard = stale
    ? (project ? "TAKEOVER_OR_RECLAIM_REQUIRED" : "PROJECT_ID_REQUIRED")
    : sameOwner ? "PASS" : project ? "ACTIVE_CARE_COLLISION" : "PROJECT_ID_REQUIRED";

  return {
    transportStatus: source.status,
    issueNumber: source.issueNumber ?? null,
    issueUrl: source.issueUrl ?? null,
    status,
    relation,
    owner: {
      projectCode: record.projectCode,
      projectName: record.projectName,
      repo: record.repo ?? null,
      branch: record.branch ?? null,
      prNumber: record.prNumber ?? null,
      claimedAt: record.claimedAt ?? null,
      lastHeartbeatAt: record.lastHeartbeatAt ?? null,
    },
    currentProject: project,
    freshnessAt,
    leaseHours,
    evidence,
    materialEditGuard,
  };
}

export function listCare({ root, storePath = null, offline = false }) {
  const config = loadCareConfig(root);
  if (storePath) {
    const store = readStore(storePath);
    return Object.values(store.records ?? {});
  }
  if (offline) return [];
  return listCareIssues(config).map((item) => parseCareRecord(item.body)).filter(Boolean);
}

function readCareRecord({ config, featureCode, storePath, offline }) {
  if (storePath) {
    const store = readStore(storePath);
    return { status: "FILE_STORE", record: store.records?.[featureCode] ?? null, issueNumber: null, issueUrl: null };
  }
  if (offline) return { status: "OFFLINE", record: null, issueNumber: null, issueUrl: null };
  try {
    const title = `${config.issueTitlePrefix} ${featureCode}`;
    const issue = listCareIssues(config).find((item) => item.title === title) ?? null;
    return { status: "PASS", record: issue ? parseCareRecord(issue.body) : null, issueNumber: issue?.number ?? null, issueUrl: issue?.html_url ?? null };
  } catch (error) {
    return { status: "UNAVAILABLE", error: error.message, record: null };
  }
}

export function careIssuesEndpoint(config) {
  return `repos/${config.careRepository}/issues?state=all&per_page=100&sort=updated&direction=desc`;
}

function listCareIssues(config) {
  const endpoint = careIssuesEndpoint(config);
  // Inspect all pages, not just the 100 most recently updated issues.
  const pages = ghJson(["api", "--paginate", "--slurp", endpoint]);
  const result = Array.isArray(pages) ? pages.flatMap(page => Array.isArray(page) ? page : []) : [];
  return result.filter(item => !item.pull_request && item.title?.startsWith(config.issueTitlePrefix + " "));
}

function collectActivityEvidence(record) {
  const evidence = {};
  if (record.repo && record.prNumber) {
    try {
      const pr = ghJson(["api", `repos/${record.repo}/pulls/${record.prNumber}`]);
      if (pr?.state === "open") evidence.prUpdatedAt = pr.updated_at ?? null;
    } catch {}
  }
  if (record.repo && record.branch) {
    try {
      const commit = ghJson(["api", `repos/${record.repo}/commits/${encodeURIComponent(record.branch)}`]);
      evidence.branchCommitAt = commit?.commit?.committer?.date ?? commit?.commit?.author?.date ?? null;
    } catch {}
  }
  return evidence;
}

function ghJson(args) {
  const output = execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(output || "{}");
}

function readStore(path) {
  if (!existsSync(path)) return { schemaVersion: 1, records: {} };
  return JSON.parse(readFileSync(path, "utf8"));
}

function parseCareRecord(body) {
  if (!body) return null;
  const escaped = CARE_MARKER_START.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = body.match(new RegExp(`${escaped}\\n([\\s\\S]*?)\\n${CARE_MARKER_END}`));
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch { return null; }
}

function latestIso(...values) {
  const valid = values.filter(Boolean).map((value) => new Date(value)).filter((date) => !Number.isNaN(date.getTime()));
  if (!valid.length) return null;
  return new Date(Math.max(...valid.map((date) => date.getTime()))).toISOString();
}

function careFailure(status, error, projectCode) {
  return {
    transportStatus: status,
    status: "UNKNOWN",
    relation: "UNKNOWN",
    owner: null,
    currentProject: projectCode ? { projectCode } : null,
    freshnessAt: null,
    leaseHours: null,
    materialEditGuard: "CARE_LOOKUP_REQUIRED",
    error,
  };
}
