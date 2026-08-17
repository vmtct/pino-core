import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(readFileSync(join(root, "docs/features/feature-registry.json"), "utf8"));
const errors = [];

for (const feature of registry.features ?? []) {
  if (feature.governanceMode !== "STANDARD_V1") continue;
  if (feature.foundationReviewStatus === "INHERITED_COMPLETE") continue;
  if (feature.foundationReviewStatus !== "COMPLETE") continue;

  const source = readFileSync(join(root, feature.specPath), "utf8");
  if (!/^## Platform Foundations Review\s*$/mi.test(source)) {
    errors.push(`${feature.featureId}: approved STANDARD_V1 spec is missing 'Platform Foundations Review' heading`);
    continue;
  }

  for (let number = 1; number <= 7; number += 1) {
    const pattern = new RegExp(`^###\\s+F${number}(?:\\.|\\s)`, "mi");
    if (!pattern.test(source)) errors.push(`${feature.featureId}: Platform Foundations Review is missing F${number}`);
  }
}

if (errors.length) {
  console.error("Platform Foundations verification failed:\n");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log("Platform Foundations reviews verified for approved STANDARD_V1 features.");
