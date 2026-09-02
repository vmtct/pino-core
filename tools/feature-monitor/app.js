const ui = {
  cards: document.querySelector("#cards"),
  empty: document.querySelector("#emptyState"),
  glossary: document.querySelector("#glossary"),
  liveDot: document.querySelector("#liveDot"),
  liveLabel: document.querySelector("#liveLabel"),
  lastUpdated: document.querySelector("#lastUpdated"),
  modeFilters: document.querySelector("#modeFilters"),
  projectFilters: document.querySelector("#projectFilters"),
  refresh: document.querySelector("#refreshButton"),
  resultCount: document.querySelector("#resultCount"),
  search: document.querySelector("#searchInput"),
  sourceHealth: document.querySelector("#sourceHealth"),
  summary: document.querySelector("#summary"),
};

const view = { snapshot: null, mode: "ACTIVE", project: "ALL", query: "" };
let timer = null;

ui.refresh.addEventListener("click", () => load(true));
ui.search.addEventListener("input", (event) => {
  view.query = event.target.value.trim().toLowerCase();
  renderRows();
});
ui.modeFilters.addEventListener("click", (event) => {
  const button = event.target.closest("[data-mode]");
  if (!button) return;
  view.mode = button.dataset.mode;
  for (const item of ui.modeFilters.querySelectorAll("[data-mode]")) item.classList.toggle("is-selected", item === button);
  renderRows();
});
ui.projectFilters.addEventListener("click", (event) => {
  const button = event.target.closest("[data-project]");
  if (!button) return;
  view.project = button.dataset.project;
  renderProjectFilters();
  renderRows();
});
ui.cards.addEventListener("click", (event) => {
  const button = event.target.closest("[data-expand]");
  if (!button) return;
  const detail = ui.cards.querySelector('[data-detail="' + cssEscape(button.dataset.expand) + '"]');
  if (!detail) return;
  const opening = detail.hidden;
  detail.hidden = !opening;
  button.setAttribute("aria-expanded", String(opening));
  button.textContent = opening ? "Close" : "Open";
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") load(false);
});

load(false);
timer = window.setInterval(() => {
  if (document.visibilityState === "visible") load(false);
}, 20_000);
window.addEventListener("pagehide", () => window.clearInterval(timer), { once: true });

async function load(force) {
  ui.refresh.disabled = true;
  ui.refresh.setAttribute("aria-busy", "true");
  try {
    const response = await fetch(`/api/status${force ? "?refresh=1" : ""}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    view.snapshot = await response.json();
    render();
  } catch (error) {
    ui.liveDot.className = "live-dot is-partial";
    ui.liveLabel.textContent = "Monitor unavailable";
    ui.lastUpdated.textContent = error.message;
  } finally {
    ui.refresh.disabled = false;
    ui.refresh.removeAttribute("aria-busy");
  }
}

function render() {
  renderLiveState();
  renderSummary();
  renderProjectFilters();
  renderGlossary();
  renderSourceHealth();
  renderRows();
}

function renderLiveState() {
  const { sourceHealth, generatedAt } = view.snapshot;
  const healthy = sourceHealth.care === "LIVE" && ["LIVE", "NO_ACTIVE_PRS"].includes(sourceHealth.github);
  const partial = sourceHealth.care === "CACHED" || sourceHealth.github === "PARTIAL";
  ui.liveDot.className = `live-dot ${healthy ? "is-live" : partial ? "is-partial" : ""}`;
  ui.liveLabel.textContent = healthy ? "Live evidence" : partial ? "Partial / cached evidence" : "Local canonical view";
  ui.lastUpdated.textContent = formatAge(generatedAt);
}

function renderSummary() {
  const items = [
    [view.snapshot.summary.active, "Active"],
    [view.snapshot.summary.implementing, "Implementing"],
    [view.snapshot.summary.attention, "Attention"],
    [view.snapshot.summary.openPrs, "Open PRs"],
    [view.snapshot.summary.ciFail, "CI fail"],
    [view.snapshot.summary.ciPending, "CI pending"],
  ];
  ui.summary.replaceChildren(...items.map(([value, label]) => {
    const article = element("article", "summary-item");
    article.append(element("span", "summary-value", String(value)), element("span", "summary-label", label));
    return article;
  }));
}

function renderProjectFilters() {
  if (!view.snapshot) return;
  const counts = new Map();
  for (const row of view.snapshot.rows) {
    const code = projectCode(row);
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const options = [["ALL", "All projects"]];
  for (const project of view.snapshot.projects) options.push([project.projectCode, shortProject(project.projectCode)]);
  if (counts.has("UNASSIGNED")) options.push(["UNASSIGNED", "Unassigned"]);

  ui.projectFilters.replaceChildren(...options.map(([code, label]) => {
    const button = element("button", `filter-chip${view.project === code ? " is-selected" : ""}`, `${label}${code === "ALL" ? "" : ` · ${counts.get(code) ?? 0}`}`);
    button.type = "button";
    button.dataset.project = code;
    return button;
  }));
}

const READINESS_GLOSSARY = new Map([
  ["PROPOSAL_ONLY", "Discussion/design may continue; this is not implementation authority."],
  ["RECONSTRUCTED_ONLY", "Documents current behavior; future change still needs approval."],
  ["FOUNDER_REVIEW", "Product or UX decision remains open."],
  ["APPROVED_NOT_IMPLEMENTATION_READY", "Product behavior is approved, but the technical package is incomplete."],
  ["READY_WITH_PREREQUISITES", "Technical contract is sound, but a named prerequisite runtime or contract must land first."],
  ["READY_FOR_IMPLEMENTATION", "Implementation may begin against the named handoff."],
  ["IMPLEMENTING", "Code work is active; production remains unauthorized."],
  ["LOCAL_INTEGRATED", "Implementation has passed local integrated validation."],
  ["STAGING_READY", "Independent audit and required non-production validation are ready or complete as defined by the feature."],
  ["PROD_READY", "Explicit release gate is complete; production promotion may be requested."],
  ["LIVE", "Production promotion plus verification is recorded."],
]);

const IMPLEMENTATION_GLOSSARY = new Map([
  ["NOT_STARTED", "No implementation is recorded yet. Readiness may still authorize starting the work."],
  ["PARTIAL", "Some implementation exists, but the canonical feature is not recorded as complete."],
  ["IMPLEMENTED", "The canonical implementation is recorded as complete. This does not by itself mean staging-ready, prod-ready, or live."],
]);

function renderGlossary() {
  if (!view.snapshot) return;
  const readinessCounts = countBy(view.snapshot.rows, (row) => row.readinessStatus);
  const implementationCounts = countBy(view.snapshot.rows, (row) => row.implementationStatus);
  const details = element("details", "glossary-panel");
  const summary = element("summary", "glossary-summary");
  summary.append(element("strong", "", "Delivery flow"), element("span", "", "Readiness path, side states, and implementation axis"));
  details.append(summary);

  const intro = element("div", "glossary-distinction");
  intro.append(
    glossaryDistinction("Readiness", "Which delivery gate is authorized or has been reached."),
    glossaryDistinction("Implementation", "How much canonical code/runtime implementation is recorded."),
  );

  const main = element("section", "flow-section");
  main.append(
    flowHeading("Canonical readiness path", "The normal forward path for material feature delivery. Counts show current registered slices."),
    flowLane("1 - Define and authorize", [
      "PROPOSAL_ONLY",
      "FOUNDER_REVIEW",
      "APPROVED_NOT_IMPLEMENTATION_READY",
      "READY_FOR_IMPLEMENTATION",
    ], READINESS_GLOSSARY, readinessCounts),
    flowLane("2 - Build and release", [
      "IMPLEMENTING",
      "LOCAL_INTEGRATED",
      "STAGING_READY",
      "PROD_READY",
      "LIVE",
    ], READINESS_GLOSSARY, readinessCounts),
  );

  const side = element("section", "flow-section");
  side.append(flowHeading("Side states - not extra forward steps", "These states branch from the main path and should not be read as the next numbered stage."));
  const sideGrid = element("div", "side-state-grid");
  sideGrid.append(
    sideState(
      "READY_WITH_PREREQUISITES",
      READINESS_GLOSSARY.get("READY_WITH_PREREQUISITES"),
      readinessCounts.get("READY_WITH_PREREQUISITES") ?? 0,
      "Hold after technical contract is sound. Once named prerequisites land, continue to READY_FOR_IMPLEMENTATION.",
    ),
    sideState(
      "RECONSTRUCTED_ONLY",
      READINESS_GLOSSARY.get("RECONSTRUCTED_ONLY"),
      readinessCounts.get("RECONSTRUCTED_ONLY") ?? 0,
      "Current-state evidence only. A future material change must re-enter proposal / approval; this is not stage 2 of the main path.",
    ),
  );
  side.append(sideGrid);

  const implementation = element("section", "flow-section implementation-flow-section");
  implementation.append(
    flowHeading("Implementation axis", "Read this beside Readiness, not as the same pipeline."),
    glossaryFlow(["NOT_STARTED", "PARTIAL", "IMPLEMENTED"], IMPLEMENTATION_GLOSSARY, implementationCounts),
  );
  const example = element("p", "glossary-example", "Example: READY_FOR_IMPLEMENTATION + NOT_STARTED means coding is authorized but has not started. IMPLEMENTING + PARTIAL means coding is active. LOCAL_INTEGRATED + IMPLEMENTED means implementation is complete and has passed local integrated validation.");

  details.append(intro, main, side, implementation, example);
  ui.glossary.replaceChildren(details);
}

function flowHeading(title, text) {
  const head = element("div", "flow-heading");
  head.append(element("h3", "", title), element("p", "", text));
  return head;
}

function flowLane(label, codes, glossary, counts) {
  const lane = element("div", "flow-lane");
  lane.append(element("p", "flow-lane-label", label), glossaryFlow(codes, glossary, counts));
  return lane;
}

function glossaryFlow(codes, glossary, counts) {
  const flow = element("div", "status-flow");
  codes.forEach((code, index) => {
    flow.append(flowNode(code, glossary.get(code), counts.get(code) ?? 0));
    if (index < codes.length - 1) flow.append(element("span", "flow-arrow", ""));
  });
  return flow;
}

function flowNode(code, description, count) {
  const node = element("div", "flow-node" + (count ? " is-present" : ""));
  const head = element("div", "flow-node-head");
  head.append(element("code", "", code), element("span", "flow-count", String(count)));
  node.append(head, element("p", "", description ?? ""));
  return node;
}

function sideState(code, description, count, note) {
  const card = element("article", "side-state" + (count ? " is-present" : ""));
  const head = element("div", "flow-node-head");
  head.append(element("code", "", code), element("span", "flow-count", String(count)));
  card.append(head, element("p", "", description ?? ""), element("small", "", note));
  return card;
}

function glossaryDistinction(label, text) {
  const item = element("div", "glossary-distinction-item");
  item.append(element("strong", "", label), element("span", "", text));
  return item;
}

function countBy(rows, getter) {
  const counts = new Map();
  for (const row of rows) {
    const value = getter(row);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

function renderSourceHealth() {
  const health = view.snapshot.sourceHealth;
  const items = [
    ["Registry", health.registry],
    ["Care", health.care],
    ["GitHub", health.github],
  ];
  ui.sourceHealth.replaceChildren(...items.map(([label, value]) => {
    const tone = ["LIVE", "LOCAL_CANONICAL", "NO_ACTIVE_PRS"].includes(value) ? " is-good" : ["CACHED", "PARTIAL", "OFFLINE"].includes(value) ? " is-warn" : "";
    return element("span", `health-pill${tone}`, `${label}: ${human(value)}`);
  }));
}

function renderRows() {
  if (!view.snapshot) return;
  const rows = view.snapshot.rows.filter(matchesView);
  ui.resultCount.textContent = rows.length + " of " + view.snapshot.rows.length + " canonical slices";
  ui.cards.replaceChildren(rows.length ? renderTable(rows) : document.createDocumentFragment());
  ui.empty.hidden = rows.length > 0;
}

function matchesView(row) {
  if (view.project !== "ALL" && projectCode(row) !== view.project) return false;
  if (view.mode === "ACTIVE" && !row.activity?.active) return false;
  if (view.mode === "ATTENTION" && !row.attentionReasons?.length) return false;
  if (!view.query) return true;
  const haystack = [
    row.featureCode, row.featureId, row.title, row.domain, row.readinessStatus, row.implementationStatus,
    row.recordedCare?.branch, row.recordedCare?.repo, row.nextAction, row.useCase?.purpose, row.useCase?.audience,
    ...(row.packetPrs ?? []).flatMap((packet) => [packet.code, packet.repo, packet.number, packet.number ? "#" + packet.number : null, packet.packetStatus, packet.mergeState]),
    row.release?.riskClass, row.release?.riskLabel, row.release?.stagingRequirement,
    ...(row.release?.evidence?.missing ?? []),
    ...(row.useCase?.actors ?? []), ...(row.useCase?.flow ?? []), ...(row.useCase?.outcomes ?? []),
  ].filter(Boolean).join(" ").toLowerCase();
  return haystack.includes(view.query);
}

function renderTable(rows) {
  const wrapper = element("div", "table-scroll");
  const table = element("table", "slice-table");
  const thead = element("thead");
  const header = element("tr");
  for (const [label, className] of [
    ["Slice", "col-slice"], ["Purpose", "col-purpose"], ["Readiness", "col-readiness"], ["Implementation", "col-implementation"],
    ["PR / CI", "col-evidence"], ["Next", "col-next"], ["Project", "col-project"], ["", "col-open"],
  ]) header.append(tableHeader(label, className));
  thead.append(header);
  const tbody = element("tbody");
  for (const row of rows) tbody.append(renderTableRow(row), renderDetailRow(row));
  table.append(thead, tbody);
  wrapper.append(table);
  return wrapper;
}

function renderTableRow(row) {
  const tr = element("tr", "slice-row" + (row.attentionReasons?.length ? " has-attention" : ""));
  tr.dataset.feature = row.featureCode;

  const slice = tableCell("cell-slice col-slice");
  slice.append(element("strong", "feature-code", row.featureCode), element("span", "table-title", row.title));
  const purpose = tableCell("cell-purpose col-purpose");
  const purposeText = row.useCase?.purpose ?? firstOutcome(row) ?? "No explicit Purpose in canonical spec";
  const purposeNode = element("span", "table-purpose", purposeText);
  purposeNode.title = purposeText;
  purpose.append(purposeNode);

  const readiness = tableCell("col-readiness");
  readiness.append(statusCode(row.readinessStatus, "readiness"));
  const implementation = tableCell("col-implementation");
  implementation.append(statusCode(row.implementationStatus, "implementation"));
  const evidence = tableCell("col-evidence");
  evidence.append(renderEvidenceCompact(row));
  const next = tableCell("col-next");
  const nextValue = row.nextAction ?? row.checkpoint?.nextGate ?? "-";
  next.append(element("span", "table-next", human(nextValue)));
  const project = tableCell("col-project");
  project.append(element("span", "project-badge", shortProject(projectCode(row))));
  const open = tableCell("col-open");
  const button = element("button", "row-open", "Open");
  button.type = "button";
  button.dataset.expand = row.featureCode;
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-label", "Open details for " + row.featureCode);
  open.append(button);

  tr.append(slice, purpose, readiness, implementation, evidence, next, project, open);
  return tr;
}

function renderDetailRow(row) {
  const tr = element("tr", "slice-detail-row");
  tr.dataset.detail = row.featureCode;
  tr.hidden = true;
  const td = tableCell("slice-detail-cell");
  td.colSpan = 8;
  const content = element("div", "slice-detail-grid");
  if (row.useCase) content.append(renderUseCaseDetail(row.useCase));
  content.append(renderDeliveryDetail(row));
  td.append(content);
  tr.append(td);
  return tr;
}

function renderUseCaseDetail(useCase) {
  const section = element("section", "detail-panel");
  section.append(element("h3", "", "Canonical use case"));
  if (useCase.purpose) section.append(detailText("Purpose", useCase.purpose));
  if (useCase.audience) section.append(useCaseBlock("Audience", [useCase.audience]));
  if (useCase.actors?.length) section.append(useCaseBlock("Actors", useCase.actors));
  if (useCase.flow?.length) section.append(useCaseBlock("Flow", useCase.flow, true));
  if (useCase.outcomes?.length) section.append(useCaseBlock("Outcomes", useCase.outcomes));
  if (useCase.sourcePath) section.append(element("p", "use-case-source", "Source - " + useCase.sourcePath));
  return section;
}

function renderDeliveryDetail(row) {
  const section = element("section", "detail-panel");
  section.append(element("h3", "", "Delivery evidence"));
  const list = element("dl", "detail-list");
  appendDetailPair(list, "Domain / kind", row.domain + " / " + human(row.featureKind));
  appendDetailPair(list, "Readiness", row.readinessStatus);
  appendDetailPair(list, "Implementation", row.implementationStatus);
  if (row.release) {
    appendDetailPair(list, "Release", "Class " + (row.release.riskClass ?? "-") + " / " + (row.release.riskLabel ?? "UNKNOWN"));
    appendDetailPair(list, "Staging", row.release.stagingRequirement ?? "UNKNOWN");
    const missingRelease = row.release.evidence?.missing ?? [];
    appendDetailPair(list, "Release missing", missingRelease.length ? missingRelease.join(", ") : "None");
  }
  if (row.checkpoint?.stage) appendDetailPair(list, "Checkpoint", row.checkpoint.stage);
  if (row.checkpoint?.nextGate) appendDetailPair(list, "Next gate", row.checkpoint.nextGate);
  if (row.nextAction) appendDetailPair(list, "Planner", row.nextAction);
  if (row.attentionReasons?.length) appendDetailPair(list, "Attention", row.attentionReasons.join(", "));
  if (row.recordedCare) {
    appendDetailPair(list, "Care", (row.recordedCare.projectCode ?? "-") + " / " + (row.recordedCare.state ?? "UNKNOWN"));
    if (row.recordedCare.repo || row.recordedCare.branch) appendDetailPair(list, "Care branch", (row.recordedCare.repo ?? "") + (row.recordedCare.branch ? " / " + row.recordedCare.branch : ""));
    if (row.recordedCare.lastHeartbeatAt) appendDetailPair(list, "Heartbeat", formatAge(row.recordedCare.lastHeartbeatAt));
  }
  section.append(list);
  if (row.packetPrs?.length) section.append(renderPacketList(row.packetPrs));
  return section;
}

function renderEvidenceCompact(row) {
  const wrap = element("div", "compact-evidence");
  if (row.packetPrs?.length) {
    const merged = row.packetPrs.filter(packetMerged).length;
    const open = row.packetPrs.filter((packet) => packet.state === "open").length;
    const phaseCount = new Set(row.packetPrs.map((packet) => packet.phase).filter(Boolean)).size;
    const parts = [];
    if (phaseCount) parts.push(phaseCount + (phaseCount === 1 ? " phase" : " phases"));
    parts.push(row.packetPrs.length + " packets");
    if (merged) parts.push(merged + " merged");
    if (open) parts.push(open + " open");
    wrap.append(element("span", "packet-summary", parts.join(" · ")));
    const ci = aggregatePacketCi(row.packetPrs);
    if (ci !== "NONE") wrap.append(statusCode(ci, "ci"));
  } else if (row.pr) {
    const link = element("a", "table-link", "#" + row.pr.number);
    link.href = row.pr.url; link.target = "_blank"; link.rel = "noreferrer";
    wrap.append(link, statusCode(row.pr.ci?.state ?? "UNKNOWN", "ci"));
  } else if (row.recordedCare?.prNumber) {
    wrap.append(element("span", "table-muted", "#" + row.recordedCare.prNumber), statusCode("UNKNOWN", "ci"));
  } else {
    wrap.append(element("span", "table-muted", "-"));
  }
  return wrap;
}

function renderPacketList(packets) {
  const section = element("section", "packet-section");
  section.append(element("span", "use-case-label", "Delivery phases"));
  const groups = groupPacketsByPhase(packets);
  const list = element("div", "phase-list");
  for (const group of groups) {
    const phase = element("section", "phase-group");
    const merged = group.packets.filter(packetMerged).length;
    const header = element("div", "phase-header");
    header.append(
      element("strong", "phase-code", group.phase ?? "Unphased"),
      element("span", "phase-summary", group.packets.length + " packets | " + merged + " merged"),
    );
    phase.append(header);
    const packetList = element("div", "packet-list");
    for (const packet of group.packets) {
      const row = element("div", "packet-row");
      const identity = element("div", "packet-identity");
      identity.append(element("strong", "", packet.code ?? "Packet"), element("span", "", packet.surface ?? packet.repo ?? "-"));
      const link = element("a", "table-link", packet.number ? "PR #" + packet.number : "No PR");
      if (packet.url) { link.href = packet.url; link.target = "_blank"; link.rel = "noreferrer"; }
      const state = element("span", "packet-state" + (packetMerged(packet) ? " is-merged" : ""), packetMerged(packet) ? "MERGED" : String(packet.state ?? packet.mergeState ?? "UNKNOWN").toUpperCase());
      row.append(identity, link, state, statusCode(packet.ci?.state ?? "UNKNOWN", "ci"));
      packetList.append(row);
    }
    phase.append(packetList);
    list.append(phase);
  }
  section.append(list);
  return section;
}

function groupPacketsByPhase(packets) {
  const groups = new Map();
  for (const packet of packets ?? []) {
    const key = packet.phase ?? null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(packet);
  }
  return [...groups.entries()]
    .map(([phase, group]) => ({ phase, packets: group }))
    .sort((a, b) => phaseOrder(a.phase) - phaseOrder(b.phase) || String(a.phase ?? "ZZZ").localeCompare(String(b.phase ?? "ZZZ")));
}

function phaseOrder(phase) {
  const match = String(phase ?? "").match(/^F(\d+)$/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function packetMerged(packet) { return Boolean(packet?.merged) || packet?.mergeState === "MERGED"; }
function aggregatePacketCi(packets) {
  const states = new Set((packets ?? []).map((packet) => packet?.ci?.state ?? "UNKNOWN"));
  for (const state of ["FAIL", "PENDING", "UNKNOWN", "PASS", "NONE"]) if (states.has(state)) return state;
  return "NONE";
}

function statusCode(value, kind) {
  const code = String(value ?? "UNKNOWN");
  const node = element("span", "status-code status-" + kind + " status-value-" + code.toLowerCase(), code);
  const glossary = kind === "readiness" ? READINESS_GLOSSARY : kind === "implementation" ? IMPLEMENTATION_GLOSSARY : null;
  const description = glossary?.get(code);
  if (description) node.title = description;
  return node;
}

function firstOutcome(row) { return row.useCase?.outcomes?.[0] ?? null; }
function tableHeader(text, className) { const th = element("th", className, text); th.scope = "col"; return th; }
function tableCell(className) { return element("td", className); }
function detailText(label, text) { const block = element("div", "detail-text"); block.append(element("span", "use-case-label", label), element("p", "", text)); return block; }
function appendDetailPair(list, label, value) { list.append(element("dt", "", label), element("dd", "", String(value ?? "-"))); }

function useCaseBlock(label, items, ordered = false) {
  const block = element("section", "use-case-block");
  block.append(element("span", "use-case-label", label));
  const list = element(ordered ? "ol" : "ul", "use-case-list");
  for (const item of items) list.append(element("li", "", item));
  block.append(list);
  return block;
}

function cssEscape(value) { return window.CSS?.escape ? window.CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&"); }

function projectCode(row) {
  return row.recordedCare?.projectCode ?? row.project?.projectCode ?? "UNASSIGNED";
}

function shortProject(code) {
  return ({
    "PRJ-TPP": "Toppi",
    "PRJ-PSP": "Piner",
    "PRJ-PNR": "Pinoria",
    "PRJ-WFM": "Workforce",
    "PRJ-PLT": "Core",
    UNASSIGNED: "Unassigned",
  })[code] ?? code;
}

function human(value) {
  return String(value ?? "—").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatAge(value) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "—";
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function element(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}
