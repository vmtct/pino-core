const FAILURE_CONCLUSIONS = new Set([
  "action_required",
  "cancelled",
  "failure",
  "startup_failure",
  "timed_out",
]);

const PASS_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

export function normalizeRepo(repo, defaultOwner = "vmtct") {
  if (!repo) return null;
  const normalized = String(repo).trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  if (!normalized) return null;
  return normalized.includes("/") ? normalized : `${defaultOwner}/${normalized}`;
}

export function packetPhase(code) {
  const match = String(code ?? "").match(/(?:^|\/)(F\d+)(?:-|$)/i);
  return match ? match[1].toUpperCase() : null;
}

export function summarizeCiEvidence(statusPayload = null, checkRunsPayload = null) {
  const statuses = Array.isArray(statusPayload?.statuses) ? statusPayload.statuses : [];
  const checks = Array.isArray(checkRunsPayload?.check_runs) ? checkRunsPayload.check_runs : [];
  const counts = { total: statuses.length + checks.length, passed: 0, pending: 0, failed: 0 };

  for (const item of statuses) {
    const state = String(item?.state ?? "").toLowerCase();
    if (state === "success") counts.passed += 1;
    else if (state === "pending") counts.pending += 1;
    else if (state === "failure" || state === "error") counts.failed += 1;
  }

  for (const item of checks) {
    const status = String(item?.status ?? "").toLowerCase();
    const conclusion = String(item?.conclusion ?? "").toLowerCase();
    if (status !== "completed") counts.pending += 1;
    else if (FAILURE_CONCLUSIONS.has(conclusion)) counts.failed += 1;
    else if (PASS_CONCLUSIONS.has(conclusion)) counts.passed += 1;
    else counts.pending += 1;
  }

  let state = "NONE";
  if (counts.failed > 0) state = "FAIL";
  else if (counts.pending > 0) state = "PENDING";
  else if (counts.total > 0 && counts.passed === counts.total) state = "PASS";
  else if (counts.total > 0) state = "UNKNOWN";

  return { state, ...counts };
}

export function buildHomeProjectMap(projectConfig) {
  return new Map((projectConfig?.projects ?? []).map((project) => [project.homeDomain, project]));
}

export function selectPlanningProject({ feature, careRecord, projectConfig }) {
  const projects = projectConfig?.projects ?? [];
  if (careRecord?.state === "ACTIVE" && careRecord.projectCode) {
    return projects.find((project) => project.projectCode === careRecord.projectCode) ?? null;
  }
  return projects.find((project) => project.homeDomain === feature.domain) ?? null;
}

export function monitorAttentionReasons(row, recordedCare, prEvidence) {
  const reasons = [...(row.blockers ?? [])];
  const prs = rowPrEvidence(row, prEvidence);
  if (recordedCare?.state === "STALE") reasons.push("STALE_CARE");
  if (prs.some((pr) => pr?.ci?.state === "FAIL")) reasons.push("CI_FAILURE");
  if (recordedCare?.state === "ACTIVE" && prEvidence?.state && prEvidence.state !== "open") {
    reasons.push("CARE_PR_NOT_OPEN");
  }
  return [...new Set(reasons)];
}

export function summarizeRows(rows) {
  const summary = {
    total: rows.length,
    active: 0,
    implementing: 0,
    attention: 0,
    openPrs: 0,
    ciFail: 0,
    ciPending: 0,
  };
  for (const row of rows) {
    if (row.activity?.active) summary.active += 1;
    if (row.implementationStatus === "PARTIAL" || row.readinessStatus === "IMPLEMENTING") summary.implementing += 1;
    if ((row.attentionReasons ?? []).length) summary.attention += 1;
    for (const pr of rowPrEvidence(row)) {
      if (pr?.state === "open") summary.openPrs += 1;
      if (pr?.ci?.state === "FAIL") summary.ciFail += 1;
      if (pr?.ci?.state === "PENDING") summary.ciPending += 1;
    }
  }
  return summary;
}

export function summarizeReleaseEvidence({ feature, releasePlan, checkpoint, pr }) {
  const proven = new Set();
  if (pr?.ci?.state === "PASS") proven.add("CI_PASS");
  if (feature?.validationEvidencePath) proven.add("SPEC_CODE_TEST_REVIEW");

  const delivery = checkpoint?.delivery ?? {};
  const stagedByReadiness = ["STAGING_READY", "PROD_READY", "LIVE"].includes(feature?.readinessStatus) && Boolean(feature?.validationEvidencePath);
  if (delivery.staging === "PASS" || delivery.stagingE2E === "PASS" || stagedByReadiness) proven.add("EPHEMERAL_STAGING_SMOKE");
  if (delivery.stagingE2E === "PASS" || stagedByReadiness) proven.add("FULL_STAGING_E2E");
  if (delivery.production === "PASS") proven.add("CONTROLLED_PROMOTION");
  if (delivery.productionE2E === "PASS") proven.add("PRODUCTION_SMOKE");
  for (const evidence of checkpoint?.releaseEvidence ?? []) {
    const token = typeof evidence === "string" ? evidence : evidence?.type;
    if (token) proven.add(token);
  }

  const required = releasePlan?.requiredEvidence ?? [];
  return {
    proven: required.filter((item) => proven.has(item)),
    missing: required.filter((item) => !proven.has(item)),
  };
}

export function extractCanonicalUseCase(markdown, sourcePath = null) {
  const text = String(markdown ?? "");
  if (!text.trim()) return null;

  const purposeSection = findMarkdownSection(text, ["intent", "purpose"]);
  const actorSection = findMarkdownSection(text, ["actors"]);
  const audienceSection = findMarkdownSection(text, ["audience invariant", "audience"]);
  const flowSection = findMarkdownSection(text, ["canonical flow", "behavior", "intent and behavior"]);
  const outcomeSection = findMarkdownSection(text, ["acceptance"]);

  const purpose = summarizeSection(purposeSection, 420);
  const actors = extractSectionItems(actorSection, 4, 180);
  const audience = summarizeSection(audienceSection, 260);
  const flow = extractSectionItems(flowSection, 5, 200);
  const outcomes = extractSectionItems(outcomeSection, 4, 200);

  if (!purpose && !actors.length && !audience && !flow.length && !outcomes.length) return null;
  return { sourcePath, purpose, actors, audience, flow, outcomes };
}

function findMarkdownSection(markdown, names) {
  const wanted = new Set(names.map((name) => normalizeHeading(name)));
  const lines = markdown.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const heading = parseHeading(lines[index]);
    const normalized = heading ? normalizeHeading(heading.title) : null;
    if (!heading || ![...wanted].some((name) => normalized === name || normalized.startsWith(name + " "))) continue;
    const body = [];
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const next = parseHeading(lines[cursor]);
      if (next && next.level <= heading.level) break;
      body.push(lines[cursor]);
    }
    return body;
  }
  return [];
}

function parseHeading(line) {
  const match = String(line ?? "").match(/^(#{2,6})\s+(.+?)\s*#*\s*$/);
  return match ? { level: match[1].length, title: match[2] } : null;
}

function normalizeHeading(value) {
  return String(value ?? "").trim().toLowerCase().replace(/[\u0060*_]/g, "").replace(/\s+/g, " ");
}

function summarizeSection(lines, maxChars) {
  const paragraphs = [];
  let current = [];
  for (const line of lines ?? []) {
    if (!String(line).trim()) {
      if (current.length) paragraphs.push(current.join(" "));
      current = [];
      continue;
    }
    if (/^#{3,6}\s/.test(String(line))) continue;
    current.push(String(line));
  }
  if (current.length) paragraphs.push(current.join(" "));

  let result = "";
  for (const paragraph of paragraphs) {
    const cleaned = cleanMarkdownText(paragraph);
    if (!cleaned || /^(doctrine|note):?$/i.test(cleaned)) continue;
    const candidate = result ? result + " " + cleaned : cleaned;
    if (candidate.length > maxChars) {
      if (!result) return truncateText(cleaned, maxChars);
      break;
    }
    result = candidate;
    if (result.length >= Math.floor(maxChars * 0.62)) break;
  }
  return result || null;
}

function extractSectionItems(lines, maxItems, maxChars) {
  const items = [];
  let fenced = false;
  for (const rawLine of lines ?? []) {
    const raw = String(rawLine ?? "").trim();
    if (raw.startsWith("\u0060\u0060\u0060")) {
      fenced = !fenced;
      continue;
    }
    if (!raw || /^#{3,6}\s/.test(raw)) continue;
    const isList = /^[-*+]\s+/.test(raw) || /^\d+[.)]\s+/.test(raw);
    const isFlow = fenced || /(^|\s)(->|\u2192)(\s|$)/.test(raw);
    if (!isList && !isFlow && items.length > 0) continue;
    const cleaned = cleanMarkdownText(raw);
    if (!cleaned || /^(doctrine|note):?$/i.test(cleaned)) continue;
    const value = truncateText(cleaned, maxChars);
    if (!items.includes(value)) items.push(value);
    if (items.length >= maxItems) break;
  }

  if (!items.length) {
    const summary = summarizeSection(lines, maxChars);
    if (summary) items.push(summary);
  }
  return items;
}

function cleanMarkdownText(value) {
  return String(value ?? "")
    .replace(/^\s*>\s?/, "")
    .replace(/^\s*[-*+]\s+/, "")
    .replace(/^\s*\d+[.)]\s+/, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[\u0060*~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(value, maxChars) {
  if (value.length <= maxChars) return value;
  const clipped = value.slice(0, Math.max(0, maxChars - 3)).trimEnd();
  const lastSpace = clipped.lastIndexOf(" ");
  const safe = lastSpace >= Math.floor(clipped.length * 0.7) ? clipped.slice(0, lastSpace) : clipped;
  return safe + "...";
}

export function buildActivity(row) {
  const activeCare = row.recordedCare?.state === "ACTIVE";
  const livePr = rowPrEvidence(row).some((pr) => pr?.state === "open");
  const partial = row.implementationStatus === "PARTIAL" || row.readinessStatus === "IMPLEMENTING";
  const openGate = Boolean(row.checkpoint?.nextGate && row.checkpoint.nextGate !== "CLOSED");
  return { active: activeCare || livePr || partial || openGate, activeCare, livePr, partial, openGate };
}

function rowPrEvidence(row, extraPr = null) {
  const byKey = new Map();
  for (const pr of [row?.pr, ...(row?.packetPrs ?? []), extraPr]) {
    if (!pr) continue;
    const key = pr.repo && pr.number ? pr.repo + "#" + pr.number : "anonymous:" + byKey.size;
    if (!byKey.has(key)) byKey.set(key, pr);
  }
  return [...byKey.values()];
}
