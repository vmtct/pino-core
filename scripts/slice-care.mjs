// PAP-1003: Historical PLT-CARE inspection ONLY. Mutation entrypoints retired.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectCare, listCare } from "./slice-care-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const action = args.action ?? "status";
if (["claim", "heartbeat", "release", "reclaim", "transfer"].includes(action)) {
  fail("RETIRED_CARE_MUTATION: use Jira Job/Directive and real writer scope; this tool is read-only");
}
if (!["status", "list"].includes(action)) fail("Unsupported historical care inspection action " + action);
const registry = JSON.parse(readFileSync(join(root, "docs/features/feature-registry.json"), "utf8"));
const retired = JSON.parse(readFileSync(join(root, "docs/features/retired-feature-registry.json"), "utf8"));

if (action === "list") {
  if (args.feature) fail("Use status --feature for a single historical feature");
  const records = listCare({ root, storePath: args.store, offline: args.offline });
  const filtered = args.domain ? records.filter(r => r.domain === args.domain.toUpperCase()) : records;
  if (args.json) console.log(JSON.stringify(filtered, null, 2));
  else for (const r of filtered) console.log([r.featureCode, r.state, r.projectCode, r.branch].join(" | "));
} else {
  if (!args.feature) fail("status requires --feature");
  const feature = [...registry.features, ...retired.retiredFeatures]
    .find(f => f.featureCode?.toUpperCase() === args.feature.toUpperCase() || f.featureId === args.feature);
  if (!feature) fail("Unknown historical feature " + args.feature);
  const result = inspectCare({ root, feature, projectCode: args.project ?? null, storePath: args.store, offline: args.offline });
  if (args.json) console.log(JSON.stringify({ ...result, semanticAuthority: "NONE_LEGACY_FACTS_ONLY" }, null, 2));
  else {
    console.log("HISTORICAL PINO CARE — NON-AUTHORITATIVE");
    console.log("Record:", result.status, "Owner:", result.owner?.projectCode ?? "none");
    console.log("Historical lease state:", result.relation, "Only for forensic inspection.");
    if (result.error) console.log("Lookup:", result.error);
  }
}
function parseArgs(values) {
  const parsed = {};
  let i = 0;
  if (values[0] && !values[0].startsWith("--")) parsed.action = values[i++];
  for (; i < values.length; i++) {
    const key = values[i];
    if (key === "--json") parsed.json = true;
    else if (key === "--offline") parsed.offline = true;
    else if (["--feature","--project","--store","--domain"].includes(key)) {
      if (!values[i+1]) fail("Missing value for " + key);
      parsed[key.slice(2)] = values[++i];
    } else fail("Unknown/retired argument " + key);
  }
  return parsed;
}
function fail(message) { console.error("PINO historical care: " + message); process.exit(2); }
