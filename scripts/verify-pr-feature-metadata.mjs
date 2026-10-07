import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const registry = JSON.parse(readFileSync(join(root, "docs/features/feature-registry.json"), "utf8"));
const careConfig = JSON.parse(readFileSync(join(root, "docs/features/care/project-registry.json"), "utf8"));
const body = (process.env.PINO_PR_BODY ?? "").replace(/\\n/g, "\n");
const eventName = process.env.GITHUB_EVENT_NAME ?? "";
const prCreatedAt = process.env.PINO_PR_CREATED_AT ?? null;

if (!body && eventName !== "pull_request") {
  console.log("PR feature metadata verification skipped outside pull_request context.");
  process.exit(0);
}

const field = (name) => body.match(new RegExp(`^${name}:\\s*(.+?)\\s*$`, "im"))?.[1]?.trim() ?? null;
const entryClass = field("Entry-Class");
const exemptReason = field("Exemption-Reason");

if (entryClass === "NON_MATERIAL_APP_LOCAL") {
  if (!exemptReason || exemptReason.length < 12) fail("NON_MATERIAL_APP_LOCAL requires a concrete Exemption-Reason (12+ chars)");
  console.log("PR delivery metadata verified: NON_MATERIAL_APP_LOCAL exemption.");
  process.exit(0);
}

const featureCode = field("Feature-Code");
const featureId = field("Feature-Id");
const domain = field("Feature-Domain");
const projectCode = field("Project-Code");
if (!featureCode || !featureId || !domain || !entryClass) fail("Material PR requires Feature-Code, Feature-Id, Feature-Domain, and Entry-Class");
const allowedClasses = new Set(["NEW_MATERIAL_FEATURE", "EXISTING_GOVERNED_FEATURE", "PRE_GOVERNANCE_BRANCH", "INCIDENT_OR_BUGFIX"]);
if (!allowedClasses.has(entryClass)) fail(`Unsupported material Entry-Class ${entryClass}`);

const feature = registry.features.find((item) => item.featureCode === featureCode);
if (!feature) fail(`Unknown Feature-Code ${featureCode}`);
if (feature.featureId !== featureId) fail(`Feature-Id ${featureId} does not match ${featureCode} -> ${feature.featureId}`);
if (feature.domain !== domain) fail(`Feature-Domain ${domain} does not match ${featureCode} -> ${feature.domain}`);

const cutoff = new Date(careConfig.prProjectCodeRequiredAfter);
const created = prCreatedAt ? new Date(prCreatedAt) : null;
const requireProjectCode = Boolean(created && !Number.isNaN(created.getTime()) && created >= cutoff);
if (requireProjectCode && !projectCode) fail(`Material PR created after ${careConfig.prProjectCodeRequiredAfter} requires Project-Code`);
if (projectCode && !careConfig.projects.some((project) => project.projectCode === projectCode)) fail(`Unknown Project-Code ${projectCode}`);

const projectSummary = projectCode ? ` / ${projectCode}` : requireProjectCode ? "" : " / grandfathered Project-Code";
console.log(`PR delivery metadata verified: ${featureCode} (${featureId}) / ${entryClass}${projectSummary}.`);

function fail(message) {
  console.error(`PR delivery metadata verification failed: ${message}`);
  process.exit(1);
}

