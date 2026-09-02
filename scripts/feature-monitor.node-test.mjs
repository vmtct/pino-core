import test from "node:test";
import assert from "node:assert/strict";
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

test("normalizes care repository names without inventing another owner", () => {
  assert.equal(normalizeRepo("pino-core"), "vmtct/pino-core");
  assert.equal(normalizeRepo("vmtct/pino-team-os.git"), "vmtct/pino-team-os");
  assert.equal(normalizeRepo("https://github.com/vmtct/toppi.git"), "vmtct/toppi");
  assert.equal(normalizeRepo(null), null);
});

test("packet phase is derived only from canonical F packet codes", () => {
  assert.equal(packetPhase("PSP-PIANO/F0-CORE"), "F0");
  assert.equal(packetPhase("PSP-PIANO/F12-PINER"), "F12");
  assert.equal(packetPhase("PSP-PIANO/CORE"), null);
  assert.equal(packetPhase(null), null);
});

test("CI evidence reports failure before pending and never implies release authority", () => {
  const result = summarizeCiEvidence(
    { statuses: [{ state: "success" }] },
    { check_runs: [{ status: "completed", conclusion: "failure" }, { status: "in_progress", conclusion: null }] },
  );
  assert.deepEqual(result, { state: "FAIL", total: 3, passed: 1, pending: 1, failed: 1 });
});

test("CI evidence can be pass, pending, or absent", () => {
  assert.equal(summarizeCiEvidence({ statuses: [{ state: "success" }] }, { check_runs: [] }).state, "PASS");
  assert.equal(summarizeCiEvidence(null, { check_runs: [{ status: "queued", conclusion: null }] }).state, "PENDING");
  assert.equal(summarizeCiEvidence(null, null).state, "NONE");
});

test("planning project follows active care before home domain", () => {
  const projectConfig = {
    projects: [
      { projectCode: "PRJ-PNR", homeDomain: "PINORIA" },
      { projectCode: "PRJ-PLT", homeDomain: "PLATFORM" },
    ],
  };
  const selected = selectPlanningProject({
    feature: { domain: "PLATFORM" },
    careRecord: { state: "ACTIVE", projectCode: "PRJ-PNR" },
    projectConfig,
  });
  assert.equal(selected.projectCode, "PRJ-PNR");
});

test("attention stays evidence-based", () => {
  const reasons = monitorAttentionReasons(
    { blockers: ["DEPENDENCY_BLOCKED"] },
    { state: "ACTIVE" },
    { state: "open", ci: { state: "FAIL" } },
  );
  assert.deepEqual(reasons, ["DEPENDENCY_BLOCKED", "CI_FAILURE"]);
});

test("activity and summary keep implementation, PR, care, and CI as separate evidence", () => {
  const row = {
    implementationStatus: "PARTIAL",
    readinessStatus: "IMPLEMENTING",
    checkpoint: { nextGate: "PACKET_LOCAL" },
    recordedCare: { state: "ACTIVE" },
    pr: { state: "open", ci: { state: "PENDING" } },
    attentionReasons: [],
  };
  row.activity = buildActivity(row);
  assert.deepEqual(row.activity, { active: true, activeCare: true, livePr: true, partial: true, openGate: true });
  assert.deepEqual(summarizeRows([row]), {
    total: 1,
    active: 1,
    implementing: 1,
    attention: 0,
    openPrs: 1,
    ciFail: 0,
    ciPending: 1,
  });
});

test("release evidence stays conservative and uses canonical staging readiness", () => {
  const releasePlan = { requiredEvidence: ["EXACT_ARTIFACT", "CI_PASS", "SPEC_CODE_TEST_REVIEW", "FULL_STAGING_E2E", "PRODUCTION_PREFLIGHT", "CONTROLLED_PROMOTION", "PRODUCTION_ROLLBACK_READY", "PRODUCTION_SMOKE"] };
  const result = summarizeReleaseEvidence({ feature: { readinessStatus: "STAGING_READY", validationEvidencePath: "docs/audit.md" }, releasePlan, checkpoint: null, pr: null });
  assert.deepEqual(result.proven, ["SPEC_CODE_TEST_REVIEW", "FULL_STAGING_E2E"]);
  assert.deepEqual(result.missing, ["EXACT_ARTIFACT", "CI_PASS", "PRODUCTION_PREFLIGHT", "CONTROLLED_PROMOTION", "PRODUCTION_ROLLBACK_READY", "PRODUCTION_SMOKE"]);
});
test("explicit release checkpoint evidence can close production gates without inference", () => {
  const releasePlan = { requiredEvidence: ["EXACT_ARTIFACT", "CONTROLLED_PROMOTION", "PRODUCTION_SMOKE"] };
  const result = summarizeReleaseEvidence({ feature: { readinessStatus: "LOCAL_INTEGRATED" }, releasePlan, checkpoint: { delivery: { production: "PASS", productionE2E: "PASS" }, releaseEvidence: ["EXACT_ARTIFACT"] }, pr: null });
  assert.deepEqual(result.proven, ["EXACT_ARTIFACT", "CONTROLLED_PROMOTION", "PRODUCTION_SMOKE"]);
  assert.deepEqual(result.missing, []);
});

test("packet PR evidence aggregates cross-repo delivery without double-counting care PR", () => {
  const row = {
    implementationStatus: "PARTIAL",
    readinessStatus: "IMPLEMENTING",
    checkpoint: { nextGate: "F0_STAGING" },
    recordedCare: { state: "ACTIVE" },
    pr: { repo: "vmtct/pino-core", number: 449, state: "closed", merged: true, ci: { state: "PASS" } },
    packetPrs: [
      { repo: "vmtct/pino-core", number: 449, state: "closed", merged: true, ci: { state: "PASS" } },
      { repo: "vmtct/pino-team-os", number: 267, state: "open", merged: false, ci: { state: "PENDING" } },
      { repo: "vmtct/pino-web", number: 75, state: "closed", merged: true, ci: { state: "PASS" } },
    ],
    attentionReasons: [],
  };
  row.activity = buildActivity(row);
  assert.equal(row.activity.livePr, true);
  assert.deepEqual(summarizeRows([row]), {
    total: 1,
    active: 1,
    implementing: 1,
    attention: 0,
    openPrs: 1,
    ciFail: 0,
    ciPending: 1,
  });
});

test("packet CI failure contributes attention even when care PR is green", () => {
  const row = { blockers: [], packetPrs: [{ repo: "vmtct/pino-web", number: 75, ci: { state: "FAIL" } }] };
  assert.deepEqual(monitorAttentionReasons(row, { state: "ACTIVE" }, { state: "open", ci: { state: "PASS" } }), ["CI_FAILURE"]);
});

test("canonical use case stays derived from explicit spec sections", () => {
  const markdown = [
    "# Example",
    "",
    "## Intent",
    "Let a family discover a bounded session and reserve one canonical seat.",
    "",
    "## Actors",
    "- Guardian",
    "- Child learner",
    "",
    "## Canonical flow",
    "\u0060\u0060\u0060text",
    "Browse listing",
    "  -> inspect availability",
    "  -> submit registration",
    "\u0060\u0060\u0060",
    "",
    "## Acceptance Criteria",
    "- Sold-out sessions are not bookable.",
    "- Duplicate retries do not create duplicate registrations.",
  ].join("\n");
  const useCase = extractCanonicalUseCase(markdown, "docs/features/approved/example.md");

  assert.equal(useCase.sourcePath, "docs/features/approved/example.md");
  assert.equal(useCase.purpose, "Let a family discover a bounded session and reserve one canonical seat.");
  assert.deepEqual(useCase.actors, ["Guardian", "Child learner"]);
  assert.deepEqual(useCase.flow, ["Browse listing", "-> inspect availability", "-> submit registration"]);
  assert.deepEqual(useCase.outcomes, [
    "Sold-out sessions are not bookable.",
    "Duplicate retries do not create duplicate registrations.",
  ]);
});

test("canonical use case does not invent actors, flow, or outcomes", () => {
  const useCase = extractCanonicalUseCase("## Intent\nKeep one canonical read model.", "spec.md");
  assert.deepEqual(useCase, {
    sourcePath: "spec.md",
    purpose: "Keep one canonical read model.",
    actors: [],
    audience: null,
    flow: [],
    outcomes: [],
  });
});

test("canonical heading variants remain source-derived", () => {
  const useCase = extractCanonicalUseCase([
    "## Intent and model",
    "Keep one canonical timekeeping model.",
    "",
    "## Acceptance and readiness",
    "- Staff time remains canonical in Core.",
  ].join("\n"), "workforce.md");
  assert.equal(useCase.purpose, "Keep one canonical timekeeping model.");
  assert.deepEqual(useCase.outcomes, ["Staff time remains canonical in Core."]);
});
