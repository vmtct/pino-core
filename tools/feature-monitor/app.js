const ui = {
  cards: document.querySelector("#cards"),
  empty: document.querySelector("#emptyState"),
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
  ui.resultCount.textContent = `${rows.length} of ${view.snapshot.rows.length} canonical slices`;
  ui.cards.replaceChildren(...rows.map(renderCard));
  ui.empty.hidden = rows.length > 0;
}

function matchesView(row) {
  if (view.project !== "ALL" && projectCode(row) !== view.project) return false;
  if (view.mode === "ACTIVE" && !row.activity?.active) return false;
  if (view.mode === "ATTENTION" && !row.attentionReasons?.length) return false;
  if (!view.query) return true;
  const haystack = [
    row.featureCode,
    row.featureId,
    row.title,
    row.domain,
    row.readinessStatus,
    row.implementationStatus,
    row.recordedCare?.branch,
    row.recordedCare?.repo,
    row.nextAction,
    row.release?.riskClass,
    row.release?.riskLabel,
    row.release?.stagingRequirement,
    ...(row.release?.evidence?.missing ?? []),
  ].filter(Boolean).join(" ").toLowerCase();
  return haystack.includes(view.query);
}

function renderCard(row) {
  const card = element("article", `slice-card${row.attentionReasons?.length ? " has-attention" : ""}`);
  const head = element("div", "card-head");
  const codes = element("div", "code-stack");
  codes.append(element("span", "feature-code", row.featureCode), element("p", "feature-title", row.title));
  head.append(codes, element("span", "project-badge", shortProject(projectCode(row))));
  card.append(head);

  const meta = element("div", "meta-line");
  meta.append(element("span", "mini-pill", row.domain), element("span", "mini-pill", human(row.featureKind)));
  card.append(meta);

  const statusGrid = element("div", "status-grid");
  statusGrid.append(
    statusCell("Readiness", row.readinessStatus),
    statusCell("Delivery", row.implementationStatus),
    statusCell("Release", "Class " + (row.release?.riskClass ?? "—") + (row.release?.classificationSource === "DEFAULT_FAIL_CLOSED" ? " · Default" : "")),
    statusCell("Staging", row.release?.stagingRequirement ?? "UNKNOWN"),
  );
  card.append(statusGrid);

  if (row.release) {
    const release = element("div", "release-box");
    const policyLine = element("div", "release-line");
    policyLine.append(
      element("span", "release-label", "Release policy"),
      element("strong", "", row.release.riskLabel + " · " + (row.release.classificationSource === "EXPLICIT" ? "Explicit" : "Default fail-closed")),
    );
    release.append(policyLine);
    const missing = row.release.evidence?.missing ?? [];
    const missingLine = element("div", "release-line is-wrap");
    missingLine.append(
      element("span", "release-label", "Missing"),
      element("span", "release-missing" + (missing.length ? "" : " is-complete"), missing.length ? missing.map(human).join(" · ") : "None"),
    );
    release.append(missingLine);
    card.append(release);
  }
  const evidence = element("div", "evidence-row");
  if (row.pr) {
    const pr = element("a", "status-pill is-link", `PR #${row.pr.number} · ${human(row.pr.state)}`);
    pr.href = row.pr.url;
    pr.target = "_blank";
    pr.rel = "noreferrer";
    evidence.append(pr, ciPill(row.pr.ci));
  } else if (row.recordedCare?.prNumber) {
    evidence.append(element("span", "status-pill", `PR #${row.recordedCare.prNumber} · evidence unavailable`));
  }
  if (row.checkpoint?.stage) evidence.append(element("span", "status-pill", `Checkpoint · ${human(row.checkpoint.stage)}`));
  if (row.checkpoint?.nextGate) evidence.append(element("span", "status-pill", `Next · ${human(row.checkpoint.nextGate)}`));
  if (evidence.childElementCount) card.append(evidence);

  if (row.attentionReasons?.length) {
    card.append(element("div", "attention-box", `Needs attention · ${row.attentionReasons.map(human).join(" · ")}`));
  }

  if (row.recordedCare) {
    const care = element("div", "care-box");
    care.append(careLine("Care", `${row.recordedCare.projectCode ?? "—"} · ${human(row.recordedCare.state ?? "UNKNOWN")}`));
    if (row.recordedCare.repo || row.recordedCare.branch) care.append(careLine("Branch", `${row.recordedCare.repo ?? ""}${row.recordedCare.branch ? ` · ${row.recordedCare.branch}` : ""}`));
    if (row.recordedCare.lastHeartbeatAt) care.append(careLine("Heartbeat", formatAge(row.recordedCare.lastHeartbeatAt)));
    card.append(care);
  }

  if (row.nextAction) {
    const next = element("div", "next-action");
    next.append(element("span", "", "Planner: "), element("strong", "", human(row.nextAction)));
    card.append(next);
  }
  return card;
}

function renderUseCase(useCase) {
  const wrapper = element("div", "use-case");
  if (useCase.purpose) {
    const purpose = element("div", "purpose-line");
    purpose.append(element("span", "purpose-label", "Purpose"), element("p", "purpose-text", useCase.purpose));
    wrapper.append(purpose);
  }

  const details = element("details", "use-case-details");
  const summary = element("summary", "use-case-summary");
  summary.append(element("span", "", "Use case"), element("span", "use-case-source-tag", "Canonical spec"));
  details.append(summary);

  const body = element("div", "use-case-body");
  if (useCase.audience) body.append(useCaseBlock("Audience", [useCase.audience]));
  if (useCase.actors?.length) body.append(useCaseBlock("Actors", useCase.actors));
  if (useCase.flow?.length) body.append(useCaseBlock("Flow", useCase.flow, true));
  if (useCase.outcomes?.length) body.append(useCaseBlock("Outcomes", useCase.outcomes));
  if (useCase.sourcePath) body.append(element("p", "use-case-source", "Source - " + useCase.sourcePath));
  details.append(body);
  wrapper.append(details);
  return wrapper;
}

function useCaseBlock(label, items, ordered = false) {
  const block = element("section", "use-case-block");
  block.append(element("span", "use-case-label", label));
  const list = element(ordered ? "ol" : "ul", "use-case-list");
  for (const item of items) list.append(element("li", "", item));
  block.append(list);
  return block;
}

function statusCell(label, value) {
  const cell = element("div", "status-cell");
  cell.append(element("span", "", label), element("strong", "", human(value)));
  return cell;
}

function ciPill(ci) {
  const state = ci?.state ?? "UNKNOWN";
  const tone = state === "PASS" ? " is-pass" : state === "FAIL" ? " is-fail" : state === "PENDING" ? " is-pending" : "";
  const detail = ci?.total ? ` · ${ci.passed}/${ci.total}` : "";
  return element("span", `status-pill${tone}`, `CI · ${human(state)}${detail}`);
}

function careLine(label, text) {
  const row = element("div", "care-row");
  row.append(element("span", "care-label", label), element("span", "truncate", text));
  return row;
}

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
