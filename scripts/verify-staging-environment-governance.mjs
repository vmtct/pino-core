import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8").replace(/^\uFEFF/, "");
const config = JSON.parse(read("wrangler.jsonc"));
const registry = JSON.parse(read("ops/staging-resource-registry.json"));
const errors = [];

assertEqual(registry.canonical?.worker, "pino-core-staging", "canonical staging Worker");
assertEqual(registry.canonical?.d1, "pino-core-staging", "canonical staging D1");
assertEqual(registry.canonical?.status, "active", "canonical staging status");
assertEqual(config.env?.staging?.name, registry.canonical.worker, "wrangler staging Worker");
const stagingDb = (config.env?.staging?.d1_databases ?? []).find((item) => item.binding === "DB");
assertEqual(stagingDb?.database_name, registry.canonical.d1, "wrangler staging D1");

const permanentFeatureResources = (registry.feature_resources ?? []).filter((item) => item.status === "active");
if (permanentFeatureResources.length > 0) errors.push("feature staging resources may not have permanent active status");
for (const item of registry.feature_resources ?? []) {
  if (item.status === "temporary-active" && (!item.owner || !item.created_on || !item.retirement_condition)) {
    errors.push(`${item.name} temporary resource requires owner, created_on and retirement_condition`);
  }
}

const activeConfigFiles = [
  "wrangler.jsonc",
  ...walk(".github/workflows"),
  ...walk("ops").filter((path) => path !== "ops/staging-resource-registry.json"),
];
for (const item of registry.feature_resources ?? []) {
  if (!String(item.status).startsWith("retired-")) continue;
  for (const path of activeConfigFiles) {
    if (read(path).includes(item.name)) errors.push(`retired staging resource ${item.name} is referenced by active config ${path}`);
  }
}

if (errors.length) {
  for (const error of errors) console.error(`staging-governance: ${error}`);
  process.exitCode = 1;
} else {
  console.log("staging-governance: canonical staging and feature-resource lifecycle valid");
}

function walk(path) {
  const base = join(root, path);
  const output = [];
  visit(base);
  return output;

  function visit(current) {
    for (const name of readdirSync(current)) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) visit(full);
      else output.push(relative(root, full).replaceAll("\\", "/"));
    }
  }
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}`);
}
