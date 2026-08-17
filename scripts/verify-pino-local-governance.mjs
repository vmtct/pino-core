import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(readFileSync(join(root, "docs/features/feature-registry.json"), "utf8"));
const local = JSON.parse(readFileSync(join(root, "tools/pino-local/pino-local.config.json"), "utf8"));
const byId = new Map(registry.features.map((feature) => [feature.featureId, feature]));
const errors = [];

for (const draft of local.drafts ?? []) {
  if (!draft.featureId) {
    if (!draft.governanceExemptReason) errors.push(`${draft.key}: unregistered draft requires governanceExemptReason`);
    continue;
  }

  const feature = byId.get(draft.featureId);
  if (!feature) {
    errors.push(`${draft.key}: unknown featureId ${draft.featureId}`);
    continue;
  }

  if (draft.governanceReadiness !== feature.readinessStatus) {
    errors.push(`${draft.key}: governanceReadiness ${draft.governanceReadiness ?? "<missing>"} != registry ${feature.readinessStatus}`);
  }

  if (!String(draft.badge ?? "").includes(feature.readinessStatus)) {
    errors.push(`${draft.key}: menu badge must visibly include ${feature.readinessStatus}`);
  }
}

if (errors.length) {
  console.error("PINO Local governance verification failed:\n");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log("PINO Local governance labels match the canonical feature registry.");
