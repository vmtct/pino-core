import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { careIssuesEndpoint, claimCare, heartbeatCare, inspectCare, releaseCare, setCareHandoff, waitForCareMutation } from "./slice-care-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const feature = { featureCode: "PSP-HOME", featureId: "piner-home-scene", domain: "PINER_SPACE" };

function store() {
  return join(mkdtempSync(join(tmpdir(), "pino-care-")), "care.json");
}

test("care lookup uses the repository Issues API instead of search indexing", () => {
  const endpoint = careIssuesEndpoint({ careRepository: "vmtct/pino-core" });
  assert.equal(endpoint, "repos/vmtct/pino-core/issues?state=all&per_page=100&sort=updated&direction=desc");
  assert.doesNotMatch(endpoint, /search\/issues/);
});

test("care mutation read-back retries boundedly until the owner is visible", () => {
  let reads = 0;
  let sleeps = 0;
  const result = waitForCareMutation({
    action: "claim",
    projectCode: "PRJ-PSP",
    attempts: 4,
    delayMs: 1,
    sleep: () => { sleeps += 1; },
    inspect: () => {
      reads += 1;
      if (reads < 3) return { status: "UNCLAIMED", owner: null, materialEditGuard: "CLAIM_REQUIRED" };
      return { status: "ACTIVE", owner: { projectCode: "PRJ-PSP" }, materialEditGuard: "PASS" };
    },
  });
  assert.equal(result.status, "ACTIVE");
  assert.equal(reads, 3);
  assert.equal(sleeps, 2);
});

test("unclaimed feature requires a project claim", () => {
  const path = store();
  const result = inspectCare({ root, feature, projectCode: "PRJ-PSP", storePath: path });
  assert.equal(result.status, "UNCLAIMED");
  assert.equal(result.materialEditGuard, "CLAIM_REQUIRED");
});

test("same project owns active care while another project collides", () => {
  const path = store();
  claimCare({ root, feature, projectCode: "PRJ-PSP", repo: "vmtct/pino-team-os", branch: "feat/PSP-HOME", storePath: path });
  const owner = inspectCare({ root, feature, projectCode: "PRJ-PSP", storePath: path });
  assert.equal(owner.status, "ACTIVE");
  assert.equal(owner.relation, "OWNED_BY_THIS_PROJECT");
  assert.equal(owner.materialEditGuard, "PASS");

  const other = inspectCare({ root, feature, projectCode: "PRJ-PLT", storePath: path });
  assert.equal(other.relation, "COLLISION");
  assert.equal(other.materialEditGuard, "ACTIVE_CARE_COLLISION");
});

test("active foreign care cannot be silently taken over", () => {
  const path = store();
  claimCare({ root, feature, projectCode: "PRJ-PSP", storePath: path });
  assert.throws(
    () => claimCare({ root, feature, projectCode: "PRJ-PLT", storePath: path }),
    /actively cared for by PRJ-PSP/,
  );
});

test("Founder-approved transfer changes care owner with reason", () => {
  const path = store();
  claimCare({ root, feature, projectCode: "PRJ-PSP", storePath: path });
  claimCare({
    root, feature, projectCode: "PRJ-PLT", storePath: path,
    transfer: true, founderApproved: true,
    reason: "Founder explicitly moved this slice to Production.",
  });
  const result = inspectCare({ root, feature, projectCode: "PRJ-PLT", storePath: path });
  assert.equal(result.owner.projectCode, "PRJ-PLT");
  assert.equal(result.materialEditGuard, "PASS");
});

test("expired lease becomes stale and can be reclaimed", () => {
  const path = store();
  claimCare({
    root, feature, projectCode: "PRJ-PSP", storePath: path,
    now: new Date("2026-08-30T00:00:00Z"),
  });
  const stale = inspectCare({
    root, feature, projectCode: "PRJ-PLT", storePath: path,
    now: new Date("2026-08-31T00:01:00Z"),
  });
  assert.equal(stale.status, "STALE");
  assert.equal(stale.materialEditGuard, "TAKEOVER_OR_RECLAIM_REQUIRED");
});

test("heartbeat refreshes owner and release makes the feature available", () => {
  const path = store();
  claimCare({ root, feature, projectCode: "PRJ-PSP", storePath: path });
  heartbeatCare({ root, feature, projectCode: "PRJ-PSP", prNumber: 321, storePath: path });
  const active = inspectCare({ root, feature, projectCode: "PRJ-PSP", storePath: path });
  assert.equal(active.owner.prNumber, 321);
  releaseCare({ root, feature, projectCode: "PRJ-PSP", storePath: path });
  const released = inspectCare({ root, feature, projectCode: "PRJ-PLT", storePath: path });
  assert.equal(released.status, "UNCLAIMED");
});

test("unknown project identity fails closed", () => {
  const path = store();
  const result = inspectCare({ root, feature, projectCode: "PRJ-NOT-REAL", storePath: path });
  assert.equal(result.status, "UNKNOWN");
  assert.equal(result.materialEditGuard, "CARE_LOOKUP_REQUIRED");
});

test("retired feature cannot receive slice care", () => {
  const script = join(root, "scripts/slice-care.mjs");
  const result = spawnSync(process.execPath, [script, "status", "--feature", "PLT-SESSION-LEGACY", "--offline"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /RETIRED and cannot be cared for/);
});

test("same-project care can persist a MERGE_READY handoff", () => {
  const path = store();
  claimCare({ root, feature, projectCode: "PRJ-PSP", repo: "vmtct/pino-team-os", branch: "feat/PSP-HOME", prNumber: 321, storePath: path });
  setCareHandoff({ root, feature, projectCode: "PRJ-PSP", handoff: { state: "MERGE_READY", candidateSha: "a".repeat(40) }, storePath: path });
  const active = inspectCare({ root, feature, projectCode: "PRJ-PSP", storePath: path });
  assert.equal(active.owner.projectCode, "PRJ-PSP");
  const stored = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(stored.records[feature.featureCode].handoff.state, "MERGE_READY");
});
