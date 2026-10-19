import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveReleasePlan } from "./lib/release-authority.mjs";

const root = resolve(import.meta.dirname, "..");
const registry = JSON.parse(readFileSync(resolve(root, "docs/features/feature-registry.json"), "utf8"));

const args = process.argv.slice(2);
const featureArg = readArg(args, "--feature");
const asJson = args.includes("--json");

if (!featureArg) fail("usage: npm run release:plan -- --feature <FEATURE_CODE|feature-id> [--json]");

const feature = registry.features.find((row) => row.featureCode === featureArg || row.featureId === featureArg);
if (!feature) fail(`unknown feature ${featureArg}`);
const plan = resolveReleasePlan(feature);

if (asJson) {
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}
console.log(`Feature: ${plan.featureCode} (${plan.featureId})`);
console.log(`Readiness: ${plan.readinessStatus}`);
console.log(`Release classification: ${plan.releaseClassification}`);
console.log(`Staging requirement: ${plan.stagingRequirement}`);
console.log("Required evidence: supplied by the live Jira Release Job and applicable Directives.");
console.log(`Production authority: ${plan.productionAuthority}`);

function readArg(values, name) {
  const index = values.indexOf(name);
  return index >= 0 ? values[index + 1] ?? null : null;
}

function fail(message) {
  console.error(message);
  process.exit(2);
}
