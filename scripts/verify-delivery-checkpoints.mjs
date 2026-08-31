import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(readFileSync(join(root, "docs/features/feature-registry.json"), "utf8"));
const contractEpochs = JSON.parse(readFileSync(join(root, ".pino/contract-epochs.json"), "utf8"));
const knownContractEpochs = new Map((contractEpochs.contracts ?? []).map((contract) => [contract.id, contract.epoch]));
const directory = join(root, "docs/features/delivery");
const validStatuses = new Set(["NOT_STARTED", "IN_PROGRESS", "PASS", "FAIL", "BLOCKED", "UNKNOWN", "NOT_REQUIRED"]);
const byId = new Map(registry.features.map((feature) => [feature.featureId, feature]));
const seen = new Set();
const errors = [];
const fail = (message) => errors.push(message);

if (!existsSync(directory)) fail("docs/features/delivery is missing");

for (const name of existsSync(directory) ? readdirSync(directory).filter((entry) => entry.endsWith(".json")) : []) {
  let checkpoint;
  try {
    checkpoint = JSON.parse(readFileSync(join(directory, name), "utf8"));
  } catch (error) {
    fail(`${name}: invalid JSON: ${error.message}`);
    continue;
  }
  if (checkpoint.schemaVersion !== 1) fail(`${name}: schemaVersion must be 1`);
  const feature = byId.get(checkpoint.featureId);
  if (!feature) {
    fail(`${name}: unknown featureId ${checkpoint.featureId ?? "<missing>"}`);
    continue;
  }
  if (name !== `${feature.featureId}.json`) fail(`${name}: filename must be ${feature.featureId}.json`);
  if (seen.has(feature.featureId)) fail(`${name}: duplicate checkpoint for ${feature.featureId}`);
  seen.add(feature.featureId);
  if (checkpoint.featureCode !== feature.featureCode) fail(`${name}: featureCode ${checkpoint.featureCode ?? "<missing>"} != ${feature.featureCode}`);
  if (checkpoint.domain !== feature.domain) fail(`${name}: domain ${checkpoint.domain ?? "<missing>"} != ${feature.domain}`);
  if (!checkpoint.stage || !/^[A-Z][A-Z0-9_]*$/.test(checkpoint.stage)) fail(`${name}: invalid stage`);
  if (!checkpoint.nextGate || typeof checkpoint.nextGate !== "string") fail(`${name}: nextGate is required`);

  if (checkpoint.contractEpochs !== undefined) {
    if (!checkpoint.contractEpochs || typeof checkpoint.contractEpochs !== "object" || Array.isArray(checkpoint.contractEpochs)) {
      fail(`${name}: contractEpochs must be an object`);
    } else {
      for (const [contractId, epoch] of Object.entries(checkpoint.contractEpochs)) {
        if (!knownContractEpochs.has(contractId)) fail(`${name}: contractEpochs has unknown contract ${contractId}`);
        if (!Number.isInteger(epoch) || epoch < 1) fail(`${name}: contractEpochs.${contractId} must be a positive integer`);
      }
    }
  }

  for (const [gate, status] of Object.entries(checkpoint.delivery ?? {})) {
    if (!validStatuses.has(status)) fail(`${name}: delivery.${gate} has invalid status ${status}`);
  }

  for (const [repo, state] of Object.entries(checkpoint.repositories ?? {})) {
    if (!repo || !state || typeof state !== "object") fail(`${name}: invalid repository entry ${repo}`);
    for (const field of ["headSha", "mainSha", "baseMainSha"]) {
      if (state?.[field] && !/^[0-9a-f]{40}$/.test(state[field])) fail(`${name}: repositories.${repo}.${field} must be a 40-char lowercase SHA`);
    }
  }

  if (checkpoint.evidence !== undefined && !Array.isArray(checkpoint.evidence)) fail(`${name}: evidence must be an array`);
  for (const [index, evidence] of (checkpoint.evidence ?? []).entries()) {
    if (!evidence || typeof evidence !== "object") fail(`${name}: evidence[${index}] must be an object`);
    if (!evidence?.gate || !evidence?.type || !evidence?.ref) fail(`${name}: evidence[${index}] requires gate + type + ref`);
    if (evidence?.sourceSha && !/^[0-9a-f]{40}$/.test(evidence.sourceSha)) fail(`${name}: evidence[${index}].sourceSha must be a 40-char lowercase SHA`);
  }
  for (const [gate, status] of Object.entries(checkpoint.delivery ?? {})) {
    if (status === "PASS" && !(checkpoint.evidence ?? []).some((evidence) => evidence?.gate === gate)) fail(`${name}: delivery.${gate}=PASS requires matching evidence`);
  }
}

if (errors.length) {
  console.error("Delivery checkpoint verification failed:\n");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Delivery checkpoints verified: ${seen.size} persisted checkpoint(s).`);
