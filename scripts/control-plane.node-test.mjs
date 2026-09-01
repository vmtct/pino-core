import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { dependencySatisfied, derivePlannerRow, normalizeExactEntry, recordedCareRelation } from "./lib/control-plane.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const policy = {
  dependencyRequirements: {
    DOMAIN_CONTRACT_AVAILABLE: ["READY_FOR_IMPLEMENTATION", "IMPLEMENTING", "LOCAL_INTEGRATED", "STAGING_READY"],
    LOCAL_INTEGRATED: ["LOCAL_INTEGRATED", "STAGING_READY"],
  },
  planner: {
    homeDomainBoost: 20,
    sameProjectCareBoost: 40,
    implementationReadyBoost: 25,
    checkpointBoost: 10,
    dependencyReadyBoost: 15,
    foreignCarePenalty: 200,
    dependencyBlockedPenalty: 150,
  },
};

const project = { projectCode: "PRJ-WFM", homeDomain: "WORKFORCE" };
const baseFeature = {
  featureCode: "WFM-X",
  featureId: "workforce-x",
  title: "Workforce X",
  domain: "WORKFORCE",
  featureKind: "PRODUCT_CAPABILITY",
  readinessStatus: "READY_FOR_IMPLEMENTATION",
  implementationStatus: "PARTIAL",
  dependencies: [],
};

test("dependency requirements fail closed when unknown", () => {
  assert.deepEqual(dependencySatisfied("UNKNOWN", "LOCAL_INTEGRATED", policy), { satisfied: false, known: false });
  assert.deepEqual(dependencySatisfied("LOCAL_INTEGRATED", "READY_FOR_IMPLEMENTATION", policy), { satisfied: false, known: true });
});

test("unclaimed implementation-ready home-domain work becomes claim then enter", () => {
  const row = derivePlannerRow({ feature: baseFeature, featureById: new Map(), project, policy });
  assert.equal(row.nextAction, "CLAIM_THEN_ENTER");
  assert.equal(row.materialCandidate, true);
  assert.equal(row.requiresEntryGate, true);
  assert.equal(row.plannerAuthority, "ADVISORY_ONLY");
});

test("foreign care blocks duplicate material work", () => {
  const row = derivePlannerRow({
    feature: baseFeature,
    featureById: new Map(),
    project,
    policy,
    careRecord: {
      state: "ACTIVE",
      projectCode: "PRJ-PNR",
      projectName: "Pinoria",
      leaseHours: 12,
      lastHeartbeatAt: new Date().toISOString(),
    },
  });
  assert.equal(row.nextAction, "DEPENDENCY_SUPPORT_OR_AUDIT_ONLY");
  assert.equal(row.materialCandidate, false);
  assert.equal(row.requiresEntryGate, true);
  assert.ok(row.blockers.includes("FOREIGN_CARE"));
});

test("heartbeat expiry is only a recheck hint, never takeover authority", () => {
  const relation = recordedCareRelation({
    state: "ACTIVE",
    projectCode: "PRJ-PNR",
    leaseHours: 1,
    lastHeartbeatAt: "2026-08-30T00:00:00.000Z",
  }, "PRJ-WFM", new Date("2026-08-31T00:00:00.000Z"));
  assert.equal(relation.state, "RECORDED_CARE_RECHECK_REQUIRED");
  assert.equal(relation.requiresLiveRecheck, true);
});

test("blocked dependency prevents implementation scheduling", () => {
  const dependency = { ...baseFeature, featureCode: "PLT-D", featureId: "dep", domain: "PLATFORM", readinessStatus: "READY_FOR_IMPLEMENTATION" };
  const feature = { ...baseFeature, dependencies: [{ featureId: "dep", requiredRuntimeState: "LOCAL_INTEGRATED" }] };
  const row = derivePlannerRow({ feature, featureById: new Map([["dep", dependency]]), project, policy });
  assert.equal(row.nextAction, "WAIT_FOR_DEPENDENCIES");
  assert.equal(row.materialCandidate, false);
  assert.equal(row.requiresEntryGate, true);
  assert.ok(row.blockers.includes("DEPENDENCY_BLOCKED"));
});

test("integrated delivery-gate work still requires exact entry", () => {
  const feature = { ...baseFeature, readinessStatus: "LOCAL_INTEGRATED", implementationStatus: "IMPLEMENTED" };
  const row = derivePlannerRow({
    feature,
    featureById: new Map(),
    project,
    policy,
    checkpoint: { stage: "LOCAL_INTEGRATED", nextGate: "STAGING" },
  });
  assert.equal(row.nextAction, "PROVE_STAGING");
  assert.equal(row.materialCandidate, false);
  assert.equal(row.requiresEntryGate, true);
});

test("planner CLI stays machine readable and fail-safe without care transport", () => {
  const output = execFileSync(process.execPath, [
    join(root, "scripts/control-plane.mjs"),
    "next",
    "--project",
    "PRJ-PLT",
    "--offline",
    "--json",
    "--limit",
    "3",
  ], { encoding: "utf8" });
  const report = JSON.parse(output);
  assert.equal(report.command, "next");
  assert.equal(report.project.projectCode, "PRJ-PLT");
  assert.equal(report.plannerAuthority, "ADVISORY_ONLY");
  assert.equal(report.careTransport, "OFFLINE");
  assert.equal(report.rows.length, 3);
  assert.ok(report.rows.every((row) => row.requiresEntryGate === true));
});

test("exact entry normalization preserves human and reconcile gates", () => {
  assert.equal(normalizeExactEntry({ drift: { action: "HUMAN_REVIEW" }, care: { materialEditGuard: "PASS" } }).decision, "HUMAN_REVIEW");
  assert.equal(normalizeExactEntry({ drift: { action: "AGENT_RECONCILE" }, care: { materialEditGuard: "PASS" } }).decision, "RECONCILE_REQUIRED");
  assert.equal(normalizeExactEntry({ drift: { action: "CONTINUE" }, care: { materialEditGuard: "PASS" }, implementationAuthority: { status: "AUTHORIZED" } }).decision, "IMPLEMENTATION_ALLOWED");
});

test("MERGE_READY care exits dev scheduling and enters Control Tower queue", () => {
  const row = derivePlannerRow({
    feature: baseFeature,
    featureById: new Map(),
    project,
    policy,
    careRecord: {
      state: "ACTIVE",
      projectCode: "PRJ-WFM",
      projectName: "Workforce",
      leaseHours: 12,
      lastHeartbeatAt: new Date().toISOString(),
      handoff: { state: "MERGE_READY", candidateSha: "a".repeat(40) },
    },
  });
  assert.equal(row.mergeReady, true);
  assert.equal(row.nextAction, "CONTROL_TOWER_MERGE_QUEUE");
  assert.equal(row.materialCandidate, false);
});
