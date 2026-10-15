import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { resolveImplementationAuthority } from "./lib/delivery-entry-policy.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/delivery-entry.mjs");

function run(...args) {
  return JSON.parse(execFileSync(process.execPath, [script, ...args, "--offline", "--json"], { cwd: root, encoding: "utf8" }));
}

test("resolves a canonical feature code explicitly", () => {
  const report = run("--feature", "WFM-ONB");
  assert.equal(report.featureId, "workforce-staff-onboarding");
  assert.equal(report.domain, "WORKFORCE");
  assert.equal(report.repository.name, "pino-core");
});

test("accepts the stable featureId as entry input", () => {
  const report = run("--feature", "toppi-enrollment-management");
  assert.equal(report.featureCode, "TPP-ENR");
  assert.equal(report.domain, "TOPPI");
});

test("fails closed on a domain mismatch", () => {
  const result = spawnSync(process.execPath, [script, "--feature", "WFM-ONB", "--domain", "PINORIA", "--offline"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /belongs to WORKFORCE/);
});

test("fails closed on an unknown feature", () => {
  const result = spawnSync(process.execPath, [script, "--feature", "PNR-NOT-REAL", "--offline"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown feature/);
});

test("reconstructed legacy feature blocks implementation authority and requires reconcile", () => {
  const report = run("--feature", "PNR-ACT");
  assert.equal(report.registry.featureKind, "LEGACY_SNAPSHOT");
  assert.equal(report.registry.readinessStatus, "RECONSTRUCTED_ONLY");
  assert.equal(report.allowedMode, "AUDIT_OR_RECONCILE");
  assert.equal(report.implementationAuthority.status, "BLOCKED");
  assert.match(report.implementationAuthority.reason, /not implementation authority/i);
  assert.equal(report.needsReconcile, true);
});

test("implementation-ready feature fails closed until care is established", () => {
  const report = run("--feature", "PLT-ACCESS");
  assert.equal(report.registry.readinessStatus, "READY_FOR_IMPLEMENTATION");
  assert.equal(report.allowedMode, "IMPLEMENT");
  assert.equal(report.care.materialEditGuard, "PROJECT_ID_REQUIRED");
  assert.equal(report.implementationAuthority.status, "BLOCKED");
  assert.ok(report.implementationAuthority.blockers.includes("CARE_PROJECT_ID_REQUIRED"));
  assert.equal(report.needsReconcile, true);
});

test("implementation authority is granted only after entry safety clears", () => {
  const authority = resolveImplementationAuthority(
    { featureKind: "PRODUCT_CAPABILITY", readinessStatus: "READY_FOR_IMPLEMENTATION" },
    "IMPLEMENT",
    { care: { materialEditGuard: "PASS" }, drift: { action: "CONTINUE" }, staleEvidence: [] },
  );
  assert.equal(authority.status, "AUTHORIZED");
  assert.deepEqual(authority.blockers, []);
});

test("implementation authority blocks unresolved contract drift", () => {
  const authority = resolveImplementationAuthority(
    { featureKind: "FOUNDATION", readinessStatus: "IMPLEMENTING" },
    "IMPLEMENT",
    { care: { materialEditGuard: "PASS" }, drift: { action: "AGENT_RECONCILE" }, staleEvidence: [] },
  );
  assert.equal(authority.status, "BLOCKED");
  assert.deepEqual(authority.blockers, ["DRIFT_AGENT_RECONCILE"]);
});

test("fails closed with successor guidance for a retired feature", () => {
  const result = spawnSync(process.execPath, [script, "--feature", "PLT-SESSION-LEGACY", "--offline"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /RETIRED/);
  assert.match(result.stderr, /PLT-DELIVERY/);
});

test("reads delivery checkpoint from the target worktree while keeping canonical drift policy", () => {
  const parent = mkdtempSync(join(tmpdir(), "pino-delivery-entry-checkpoint-"));
  const target = join(parent, "target");
  execFileSync("git", ["worktree", "add", "--detach", target, "HEAD"], { cwd: root, stdio: "ignore" });
  try {
    const checkpointPath = join(target, "docs/features/delivery/learning-syllabus-catalog.json");
    const canonicalCheckpointPath = join(root, "docs/features/delivery/learning-syllabus-catalog.json");
    const canonicalCheckpointRaw = readFileSync(canonicalCheckpointPath, "utf8");
    const checkpoint = JSON.parse(readFileSync(checkpointPath, "utf8"));
    const canonicalEpochs = JSON.parse(readFileSync(join(root, ".pino/contract-epochs.json"), "utf8"));
    const currentEpochs = Object.fromEntries(canonicalEpochs.contracts.map((contract) => [contract.id, contract.epoch]));
    for (const key of Object.keys(checkpoint.contractEpochs ?? {})) {
      if (Number.isInteger(currentEpochs[key])) checkpoint.contractEpochs[key] = currentEpochs[key];
    }
    for (const evidence of checkpoint.evidence ?? []) {
      if (!evidence.sourceSha) continue;
      evidence.historicalSourceSha = evidence.sourceSha;
      delete evidence.sourceSha;
    }
    writeFileSync(checkpointPath, `${JSON.stringify(checkpoint, null, 2)}\n`);

    const targetEpochPath = join(target, ".pino/contract-epochs.json");
    const targetEpochs = JSON.parse(readFileSync(targetEpochPath, "utf8"));
    targetEpochs.contracts.find((contract) => contract.id === "feature-governance").epoch = 999;
    writeFileSync(targetEpochPath, `${JSON.stringify(targetEpochs, null, 2)}\n`);

    const report = run("--feature", "PLT-SYLLABUS", "--worktree", target);
    assert.deepEqual(report.checkpoint.epochDrift, []);
    assert.deepEqual(report.checkpoint.staleEvidence, []);
    assert.equal(readFileSync(canonicalCheckpointPath, "utf8"), canonicalCheckpointRaw);
  } finally {
    execFileSync("git", ["worktree", "remove", "--force", target], { cwd: root, stdio: "ignore" });
    rmSync(parent, { recursive: true, force: true });
  }
});
