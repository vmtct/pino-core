import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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

export function waitForCareMutation({ inspect, action, projectCode, attempts = 8, delayMs = 250, sleep = sleepSync }) {
  let result = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    result = inspect();
    if (careMutationVisible(result, action, projectCode)) return result;
    if (attempt + 1 < attempts) sleep(delayMs);
  }
  return result;
}

export function careMutationVisible(result, action, projectCode) {
  if (!result) return false;
  if (action === "release") return result.status === "UNCLAIMED";
  return result.status === "ACTIVE" && result.owner?.projectCode === projectCode && result.materialEditGuard === "PASS";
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

export function claimCare({ root, feature, projectCode, repo, branch, prNumber = null, leaseHours = null, transfer = false, founderApproved = false, reason = null, storePath = null, now = new Date() }) {
  const config = loadCareConfig(root);
  const project = resolveProject(config, projectCode);
  if (!project) throw new Error(`Unknown Project-Code ${projectCode}`);
  const current = readCareRecord({ config, featureCode: feature.featureCode, storePath, offline: false });
  if (current.error) throw new Error(current.error);

  const existing = current.record;
  if (existing?.state === "ACTIVE" && existing.projectCode !== project.projectCode) {
    const status = inspectCare({ root, feature, projectCode, storePath, now });
    if (status.status === "ACTIVE" && !(transfer && founderApproved && reason?.length >= 12)) {
      throw new Error(`${feature.featureCode} is actively cared for by ${existing.projectCode} (${existing.projectName}). Founder-approved transfer with a concrete reason is required.`);
    }
  }

  const timestamp = now.toISOString();
  const record = {
    schemaVersion: 1,
    featureCode: feature.featureCode,
    featureId: feature.featureId,
    domain: feature.domain,
    state: "ACTIVE",
    projectCode: project.projectCode,
    projectName: project.projectName,
    repo: repo ?? existing?.repo ?? null,
    branch: branch ?? existing?.branch ?? null,
    prNumber: prNumber ?? existing?.prNumber ?? null,
    leaseHours: Number(leaseHours || existing?.leaseHours || config.defaultLeaseHours),
    claimedAt: existing?.projectCode === project.projectCode && existing?.claimedAt ? existing.claimedAt : timestamp,
    lastHeartbeatAt: timestamp,
    transferredFrom: existing?.projectCode && existing.projectCode !== project.projectCode ? existing.projectCode : null,
    transferReason: existing?.projectCode && existing.projectCode !== project.projectCode ? reason : null,
  };
  return writeCareRecord({ config, record, issueNumber: current.issueNumber, storePath, close: false });
}

export function heartbeatCare({ root, feature, projectCode, repo = null, branch = null, prNumber = null, storePath = null, now = new Date() }) {
  const config = loadCareConfig(root);
  const project = resolveProject(config, projectCode);
  if (!project) throw new Error(`Unknown Project-Code ${projectCode}`);
  const current = readCareRecord({ config, featureCode: feature.featureCode, storePath, offline: false });
  const record = current.record;
  if (!record || record.state !== "ACTIVE") throw new Error(`${feature.featureCode} has no active care claim.`);
  if (record.projectCode !== project.projectCode) throw new Error(`${feature.featureCode} is owned by ${record.projectCode}; ${project.projectCode} cannot heartbeat it.`);
  const updated = {
    ...record,
    repo: repo ?? record.repo ?? null,
    branch: branch ?? record.branch ?? null,
    prNumber: prNumber ?? record.prNumber ?? null,
    lastHeartbeatAt: now.toISOString(),
  };
  return writeCareRecord({ config, record: updated, issueNumber: current.issueNumber, storePath, close: false });
}

export function setCareHandoff({ root, feature, projectCode, handoff, storePath = null, now = new Date() }) {
  const config = loadCareConfig(root);
  const project = resolveProject(config, projectCode);
  if (!project) throw new Error(`Unknown Project-Code ${projectCode}`);
  const current = readCareRecord({ config, featureCode: feature.featureCode, storePath, offline: false });
  const record = current.record;
  if (!record || record.state !== "ACTIVE") throw new Error(`${feature.featureCode} has no active care claim.`);
  if (record.projectCode !== project.projectCode) throw new Error(`${feature.featureCode} is owned by ${record.projectCode}; ${project.projectCode} cannot update its handoff.`);
  const updated = { ...record, handoff, lastHeartbeatAt: now.toISOString() };
  return writeCareRecord({ config, record: updated, issueNumber: current.issueNumber, storePath, close: false });
}
export function releaseCare({ root, feature, projectCode, founderApproved = false, reason = null, storePath = null, now = new Date() }) {
  const config = loadCareConfig(root);
  const project = resolveProject(config, projectCode);
  if (!project) throw new Error(`Unknown Project-Code ${projectCode}`);
  const current = readCareRecord({ config, featureCode: feature.featureCode, storePath, offline: false });
  const record = current.record;
  if (!record || record.state !== "ACTIVE") throw new Error(`${feature.featureCode} has no active care claim.`);
  const foreign = record.projectCode !== project.projectCode;
  if (foreign && !(founderApproved && reason?.length >= 12)) throw new Error(`${feature.featureCode} is owned by ${record.projectCode}; Founder approval is required to release another project's claim.`);
  const updated = { ...record, state: "RELEASED", releasedAt: now.toISOString(), releaseReason: reason ?? "Feature care released by owner." };
  return writeCareRecord({ config, record: updated, issueNumber: current.issueNumber, storePath, close: true });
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
  const result = ghJson(["api", "-X", "GET", endpoint]);
  return Array.isArray(result)
    ? result.filter((item) => !item.pull_request && item.title?.startsWith(`${config.issueTitlePrefix} `))
    : [];
}

function writeCareRecord({ config, record, issueNumber, storePath, close }) {
  if (storePath) {
    const store = readStore(storePath);
    store.records ??= {};
    store.records[record.featureCode] = record;
    writeFileSync(storePath, JSON.stringify(store, null, 2) + "\n");
    return { record, issueNumber: null, issueUrl: null, transportStatus: "FILE_STORE" };
  }
  const title = `${config.issueTitlePrefix} ${record.featureCode}`;
  const body = renderCareBody(record);
  let issue;
  if (issueNumber) {
    issue = ghJson(["api", "-X", "PATCH", `repos/${config.careRepository}/issues/${issueNumber}`, "-f", `body=${body}`, "-f", `state=${close ? "closed" : "open"}`]);
  } else {
    issue = ghJson(["api", "-X", "POST", `repos/${config.careRepository}/issues`, "-f", `title=${title}`, "-f", `body=${body}`]);
  }
  return { record, issueNumber: issue?.number ?? issueNumber ?? null, issueUrl: issue?.html_url ?? null, transportStatus: "PASS" };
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

function sleepSync(milliseconds) {
  const state = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(state, 0, 0, milliseconds);
}
function ghJson(args) {
  const output = execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 4 * 1024 * 1024 });
  return JSON.parse(output || "{}");
}

function readStore(path) {
  if (!existsSync(path)) return { schemaVersion: 1, records: {} };
  return JSON.parse(readFileSync(path, "utf8"));
}

function renderCareBody(record) {
  const detail = [
    `# PINO Slice Care — ${record.featureCode}`,
    "",
    `- Feature: \`${record.featureCode}\` / \`${record.featureId}\``,
    `- Domain: \`${record.domain}\``,
    `- Project: \`${record.projectCode}\` — ${record.projectName}`,
    `- State: **${record.state}**`,
    `- Repository: \`${record.repo ?? "n/a"}\``,
    `- Branch: \`${record.branch ?? "n/a"}\``,
    `- PR: \`${record.prNumber ?? "n/a"}\``,
    `- Last heartbeat: \`${record.lastHeartbeatAt ?? "n/a"}\``,
    "",
    "This issue is coordination metadata. It is not product authority, release approval, or production authorization.",
  ].join("\n");
  return `${CARE_MARKER_START}\n${JSON.stringify(record)}\n${CARE_MARKER_END}\n\n${detail}\n`;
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
