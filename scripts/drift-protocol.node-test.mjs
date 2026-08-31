import assert from "node:assert/strict";
import test from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyDrift,
  escalateForEpochDrift,
  loadDriftProtocol,
} from "./lib/drift-protocol.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const protocol = loadDriftProtocol(root);

function classify(input) {
  return classifyDrift({
    repoName: "pino-core",
    incomingPaths: [],
    localPaths: [],
    featureDomain: "TOPPI",
    dependencyDomains: [],
    protocol,
    ...input,
  });
}

test("no incoming main movement is NONE", () => {
  const result = classify({});
  assert.equal(result.level, "NONE");
  assert.equal(result.action, "CONTINUE");
});

test("unrelated domain movement is SAFE", () => {
  const result = classify({
    incomingPaths: ["src/modules/workforce/application/timekeeping-service.ts"],
    localPaths: ["src/modules/toppi/application/toppi-enrollment-service.ts"],
  });
  assert.equal(result.level, "SAFE");
  assert.equal(result.action, "CONTINUE_WITHOUT_SYNC");
});

test("another domain contract transport remains SAFE", () => {
  const result = classify({
    incomingPaths: ["src/transport/workforce/workforce-transport.ts"],
    localPaths: ["src/modules/toppi/application/toppi-enrollment-service.ts"],
  });
  assert.equal(result.level, "SAFE");
  assert.equal(result.action, "CONTINUE_WITHOUT_SYNC");
});

test("domain-owned app service under a shared prefix stays SAFE for another domain", () => {
  const result = classify({
    incomingPaths: ["src/app/staff-onboarding-service.ts"],
    localPaths: ["src/modules/toppi/application/toppi-enrollment-service.ts"],
  });
  assert.equal(result.level, "SAFE");
  assert.equal(result.action, "CONTINUE_WITHOUT_SYNC");
});

test("domain-owned workflow under shared .github stays SAFE for another domain", () => {
  const result = classify({
    incomingPaths: [".github/workflows/workforce-onboarding-staging-verify.yml"],
    localPaths: ["src/modules/toppi/application/toppi-enrollment-service.ts"],
  });
  assert.equal(result.level, "SAFE");
  assert.equal(result.action, "CONTINUE_WITHOUT_SYNC");
});

test("wfm workflow alias stays WORKFORCE-owned under shared .github", () => {
  const result = classify({
    featureDomain: "PLATFORM",
    incomingPaths: [".github/workflows/wfm-onb-production-candidate-verify.yml"],
    localPaths: ["src/modules/toppi/application/toppi-enrollment-service.ts"],
  });
  assert.equal(result.level, "SAFE");
  assert.equal(result.action, "CONTINUE_WITHOUT_SYNC");
});

test("domain-owned workflow is CONTRACT for its own domain", () => {
  const result = classify({
    featureDomain: "WORKFORCE",
    incomingPaths: [".github/workflows/workforce-onboarding-staging-verify.yml"],
  });
  assert.equal(result.level, "CONTRACT");
  assert.equal(result.action, "AGENT_RECONCILE");
});

test("same-domain movement is CONTRACT", () => {
  const result = classify({
    featureDomain: "WORKFORCE",
    incomingPaths: ["src/modules/workforce/application/timekeeping-service.ts"],
    localPaths: ["src/modules/workforce/application/staff-member-service.ts"],
  });
  assert.equal(result.level, "CONTRACT");
  assert.equal(result.action, "AGENT_RECONCILE");
});

test("shared platform movement is CONTRACT for any feature", () => {
  const result = classify({
    incomingPaths: ["src/platform/time/system-clock.ts"],
  });
  assert.equal(result.level, "CONTRACT");
  assert.match(result.reasons.join(" "), /shared|owned|contract/i);
});

test("migration collision is DESTRUCTIVE", () => {
  const result = classify({
    featureDomain: "WORKFORCE",
    incomingPaths: ["migrations/0060_remote.sql"],
    localPaths: ["migrations/0061_local.sql"],
  });
  assert.equal(result.level, "DESTRUCTIVE");
  assert.equal(result.action, "HUMAN_REVIEW");
});

test("stale contract epoch escalates SAFE drift to CONTRACT", () => {
  const safe = classify({
    incomingPaths: ["src/modules/workforce/application/timekeeping-service.ts"],
  });
  assert.equal(safe.level, "SAFE");
  const result = escalateForEpochDrift(safe, [
    { contractId: "auth", recorded: 1, current: 2 },
  ]);
  assert.equal(result.level, "CONTRACT");
  assert.equal(result.action, "AGENT_RECONCILE");
});
