import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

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

test("implementation-ready feature keeps explicit implementation authority", () => {
  const report = run("--feature", "PLT-ACCESS");
  assert.equal(report.registry.readinessStatus, "READY_FOR_IMPLEMENTATION");
  assert.equal(report.allowedMode, "IMPLEMENT");
  assert.equal(report.implementationAuthority.status, "AUTHORIZED");
});

test("fails closed with successor guidance for a retired feature", () => {
  const result = spawnSync(process.execPath, [script, "--feature", "PLT-SESSION-LEGACY", "--offline"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /RETIRED/);
  assert.match(result.stderr, /PLT-DELIVERY/);
});
