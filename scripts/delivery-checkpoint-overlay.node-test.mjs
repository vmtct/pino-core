import assert from "node:assert/strict";
import test from "node:test";
import { selectReconciledCheckpoint } from "./lib/delivery-checkpoint-overlay.mjs";

const canonical = {
  schemaVersion: 1,
  featureCode: "PLT-SYLLABUS",
  featureId: "learning-syllabus-catalog",
  domain: "PLATFORM",
  stage: "LOCAL_INTEGRATED",
  repositories: { "pino-core": { branch: "main", headSha: "a", mainSha: "a", baseMainSha: "b" } },
  contractEpochs: { "feature-governance": 31, schema: 7, auth: 7 },
  dependencyReadiness: { "tos-access-control": "READY_FOR_IMPLEMENTATION" },
  delivery: { local: "PASS", main: "PASS" },
  evidence: [
    { gate: "main", type: "old", repo: "pino-core", historicalSourceSha: "c" },
    { gate: "local", type: "reconcile", repo: "pino-core", sourceSha: "d" },
  ],
  nextGate: "NEXT",
};
const epochs = { "feature-governance": 100, schema: 57, auth: 41 };

function reconciled() {
  const value = structuredClone(canonical);
  value.contractEpochs = structuredClone(epochs);
  value.evidence[1].historicalSourceSha = value.evidence[1].sourceSha;
  delete value.evidence[1].sourceSha;
  return value;
}

test("accepts only current-epoch plus source-to-historical reconciliation", () => {
  const result = selectReconciledCheckpoint({ canonicalCheckpoint: canonical, candidateCheckpoint: reconciled(), currentEpochs: epochs });
  assert.equal(result.applied, true);
  assert.deepEqual(result.checkpoint.contractEpochs, epochs);
  assert.equal(result.checkpoint.evidence[1].historicalSourceSha, "d");
});

test("does not report an overlay when candidate checkpoint is unchanged", () => {
  const result = selectReconciledCheckpoint({ canonicalCheckpoint: canonical, candidateCheckpoint: structuredClone(canonical), currentEpochs: epochs });
  assert.equal(result.applied, false);
  assert.deepEqual(result.checkpoint, canonical);
});

test("rejects candidate-authored delivery PASS or authority metadata changes", () => {
  for (const mutate of [
    (v) => { v.delivery.local = "PASS-BY-CANDIDATE"; },
    (v) => { v.repositories["pino-core"].mainSha = "candidate"; },
    (v) => { v.featureCode = "OTHER"; },
    (v) => { v.contractEpochs.schema = 999; },
    (v) => { v.evidence[0].historicalSourceSha = "rewritten"; },
  ]) {
    const value = reconciled();
    mutate(value);
    assert.throws(
      () => selectReconciledCheckpoint({ canonicalCheckpoint: canonical, candidateCheckpoint: value, currentEpochs: epochs }),
      /reconciliation-only transformation/,
    );
  }
});

test("rejects historicalization when canonical evidence already carries a conflicting historical binding", () => {
  const badCanonical = structuredClone(canonical);
  badCanonical.evidence[1].historicalSourceSha = "other";
  assert.throws(
    () => selectReconciledCheckpoint({ canonicalCheckpoint: badCanonical, candidateCheckpoint: reconciled(), currentEpochs: epochs }),
    /cannot rewrite an existing historical source binding/,
  );
});
