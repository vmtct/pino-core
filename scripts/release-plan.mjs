import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveReleasePlan, validateFeatureReleasePolicy, validateReleaseRiskPolicy } from "./lib/release-risk.mjs";

const root = resolve(import.meta.dirname, "..");
const registry = JSON.parse(readFileSync(resolve(root, "docs/features/feature-registry.json"), "utf8"));
const policy = JSON.parse(readFileSync(resolve(root, "docs/release-risk-policy.json"), "utf8"));

const args = process.argv.slice(2);
const featureArg = readArg(args, "--feature");
const asJson = args.includes("--json");

if (!featureArg) fail("usage: npm run release:plan -- --feature <FEATURE_CODE|feature-id> [--json]");
const policyErrors = validateReleaseRiskPolicy(policy);
if (policyErrors.length) fail(policyErrors.join("; "));

const feature = registry.features.find((row) => row.featureCode === featureArg || row.featureId === featureArg);
if (!feature) fail(`unknown feature ${featureArg}`);
const featurePolicyErrors = validateFeatureReleasePolicy(feature, policy);
if (featurePolicyErrors.length) fail(featurePolicyErrors.join("; "));
const plan = resolveReleasePlan(feature, policy);

if (asJson) {
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}
console.log(`Feature: ${plan.featureCode} (${plan.featureId})`);
console.log(`Readiness: ${plan.readinessStatus}`);
console.log(`Release risk: Class ${plan.riskClass} / ${plan.riskLabel} [${plan.classificationSource}]`);
console.log(`Staging: ${plan.stagingRequirement}`);
if (plan.riskSignals.length) console.log(`Signals: ${plan.riskSignals.join(", ")}`);
console.log("Required evidence:");
for (const evidence of plan.requiredEvidence) console.log(`- ${evidence}`);
console.log(`Production authority: ${plan.productionAuthority}`);

function readArg(values, name) {
  const index = values.indexOf(name);
  return index >= 0 ? values[index + 1] ?? null : null;
}

function fail(message) {
  console.error(message);
  process.exit(2);
}
