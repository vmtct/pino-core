import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateFeatureReleasePolicy, validateReleaseRiskPolicy } from "./lib/release-risk.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const registryPath = join(root, "docs/features/feature-registry.json");
const retiredRegistryPath = join(root, "docs/features/retired-feature-registry.json");
const releaseRiskPolicyPath = join(root, "docs/release-risk-policy.json");
const indexPath = join(root, "docs/features/INDEX.md");
const localConfigPath = join(root, "tools/pino-local/pino-local.config.json");
const writeIndex = process.argv.includes("--write-index");

const errors = [];
const fail = (message) => errors.push(message);
const repoPath = (path) => join(root, path);

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`Cannot parse JSON ${relative(root, path)}: ${error.message}`);
  }
}

function parseFrontmatter(path) {
  if (!existsSync(path)) return null;
  const source = readFileSync(path, "utf8");
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { source, values: {} };
  const values = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line || /^\s/.test(rawLine) || !line.includes(":")) continue;
    const index = line.indexOf(":");
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return { source, values };
}

function listMarkdown(path) {
  if (!existsSync(path)) return [];
  const found = [];
  for (const entry of readdirSync(path)) {
    const full = join(path, entry);
    if (statSync(full).isDirectory()) found.push(...listMarkdown(full));
    else if (entry.endsWith(".md")) found.push(full);
  }
  return found;
}

function requirePath(path, context) {
  if (!path || !existsSync(repoPath(path))) fail(`${context}: missing ${path ?? "<path>"}`);
}

function requireFrontmatter(path, expected, context) {
  const parsed = parseFrontmatter(repoPath(path));
  if (!parsed) {
    fail(`${context}: missing document ${path}`);
    return null;
  }
  for (const [key, value] of Object.entries(expected)) {
    if (!parsed.values[key]) fail(`${context}: ${path} missing frontmatter ${key}`);
    else if (value !== undefined && parsed.values[key] !== value) {
      fail(`${context}: ${path} frontmatter ${key}=${parsed.values[key]} but registry expects ${value}`);
    }
  }
  return parsed;
}

function hasHeading(source, patterns) {
  return patterns.some((pattern) => pattern.test(source));
}

function verifyHandoff(feature) {
  if (!feature.handoffPath) {
    if (feature.handoffStatus === "READY_FOR_IMPLEMENTATION") fail(`${feature.featureId}: READY_FOR_IMPLEMENTATION requires handoffPath`);
    return;
  }
  requirePath(feature.handoffPath, feature.featureId);
  const handoff = parseFrontmatter(repoPath(feature.handoffPath));
  if (!handoff) return;
  if (handoff.values.spec_status !== "APPROVED") fail(`${feature.featureId}: handoff must be subordinate to APPROVED spec`);
  if (handoff.values.document_type !== "IMPLEMENTATION_HANDOFF") fail(`${feature.featureId}: canonical handoff document_type must be IMPLEMENTATION_HANDOFF`);
  if (handoff.values.handoff_status !== feature.handoffStatus) {
    fail(`${feature.featureId}: handoff_status ${handoff.values.handoff_status ?? "<missing>"} != registry ${feature.handoffStatus}`);
  }
  if (handoff.values.feature_id && handoff.values.feature_id !== feature.featureId) {
    fail(`${feature.featureId}: handoff feature_id ${handoff.values.feature_id} does not match registry`);
  }

  if (feature.handoffStatus !== "READY_FOR_IMPLEMENTATION" && feature.handoffStatus !== "BLOCKED_BY_PREREQUISITES") return;

  const source = handoff.source;
  const commonGroups = [
    ["purpose/goal", [/^## (Purpose|Goal)$/m]],
    ["module/ownership boundary", [/^## .*Module.*boundary$/mi, /^## Required module boundary$/m]],
    ["persistence/migration", [/^## .*Persistence.*$/mi, /^## Persistence proposal$/m]],
    ["errors/operational failure", [/^## .*Errors.*$/mi]],
    ["required tests", [/^## Required test(s| gates).*$/mi]],
    ["validation commands", [/^## Validation commands$/mi]],
    ["definition of done/readiness", [/^## Definition of Done.*$/mi, /^## Handoff readiness$/mi]]
  ];
  for (const [label, patterns] of commonGroups) {
    if (!hasHeading(source, patterns)) fail(`${feature.featureId}: handoff missing ${label} section`);
  }

  const narrowFoundation = feature.featureId === "center-identity";
  if (!narrowFoundation) {
    const fullGroups = [
      ["scope", [/^## Scope$/mi]],
      ["non-goals", [/^## Non-goals$/mi]],
      ["dependencies", [/^## Dependencies and prerequisites$/mi]],
      ["access/trust", [/^## .*Access.*trust.*$/mi, /^## Cloudflare Access authentication adapter$/mi]],
      ["lifecycle/time", [/^## Lifecycle and time$/mi]],
      ["mutation safety/concurrency", [/^## .*Mutation safety.*$/mi]],
      ["audit/provenance", [/^## .*Audit.*$/mi]],
      ["policy/config implications", [/^## Policy and configuration implications$/mi]],
      ["rollout/rollback", [/^## Rollout and rollback safety$/mi]],
      ["stop conditions", [/^## Implementation stop conditions$/mi]],
      ["independent audit", [/^## Independent audit$/mi]]
    ];
    for (const [label, patterns] of fullGroups) {
      if (!hasHeading(source, patterns)) fail(`${feature.featureId}: handoff missing ${label} section`);
    }
  }
}

function relationSummary(feature, registry) {
  const byId = new Map(registry.features.map((item) => [item.featureId, item.featureCode]));
  const parts = [];
  if (feature.scopeParentFeatureId) parts.push(`child of ${byId.get(feature.scopeParentFeatureId) ?? feature.scopeParentFeatureId}`);
  if (feature.supersededByFeatureIds?.length) parts.push(`→ ${feature.supersededByFeatureIds.map((id) => byId.get(id) ?? id).join(", ")}`);
  if (feature.overlapsWithFeatureIds?.length) parts.push(`overlap: ${feature.overlapsWithFeatureIds.map((id) => byId.get(id) ?? id).join(", ")}`);
  return parts.join("; ") || "—";
}

function generateIndex(registry) {
  const lines = [
    "# PINO Feature Index",
    "",
    "> Generated from `docs/features/feature-registry.json`. Do not edit by hand.",
    "",
    `Governance version: **${registry.governanceVersion}**`,
    "",
    "| Code | Domain | Kind | Feature | Spec | Implementation | Readiness | Handoff | Scope relations |",
    "|---|---|---|---|---|---|---|---|---|"
  ];

  for (const feature of [...registry.features].sort((a, b) => a.featureCode.localeCompare(b.featureCode))) {
    const spec = `[${feature.specStatus}](${feature.specPath.replace("docs/features/", "./")})`;
    const handoff = feature.handoffPath
      ? `[${feature.handoffStatus}](${feature.handoffPath.replace("docs/features/", "./")})`
      : feature.handoffStatus;
    lines.push(`| \`${feature.featureCode}\` | ${feature.domain} | ${feature.featureKind} | \`${feature.featureId}\` — ${feature.title} | ${spec} | ${feature.implementationStatus} | **${feature.readinessStatus}** | ${handoff} | ${relationSummary(feature, registry)} |`);
  }

  lines.push("", "## Delivery rule", "", "Only `READY_FOR_IMPLEMENTATION` entries may begin canonical runtime implementation without a new Founder/product decision. `RECONSTRUCTED_ONLY` and `PROPOSAL_ONLY` are not future implementation authority.", "", "Retired feature identities are historical tombstones only and are tracked in `retired-feature-registry.json`; they are excluded from this active index and from delivery entry/care.", "");
  return lines.join("\n");
}

const registry = readJson(registryPath);
const retiredRegistry = readJson(retiredRegistryPath);
const releaseRiskPolicy = readJson(releaseRiskPolicyPath);
for (const error of validateReleaseRiskPolicy(releaseRiskPolicy)) fail(error);
if (registry.schemaVersion !== 3) fail(`Unsupported feature registry schemaVersion ${registry.schemaVersion}`);
if (!registry.governanceVersion) fail("feature-registry.json missing governanceVersion");
if (retiredRegistry.schemaVersion !== 1) fail(`Unsupported retired feature registry schemaVersion ${retiredRegistry.schemaVersion}`);
if (!retiredRegistry.governanceVersion) fail("retired-feature-registry.json missing governanceVersion");
if (!Array.isArray(retiredRegistry.retiredFeatures)) fail("retired-feature-registry.json missing retiredFeatures");
if (!Array.isArray(registry.features) || registry.features.length === 0) fail("feature-registry.json has no features");

const ids = new Set();
const codes = new Set();
const domainPrefixes = { AFTERWORK: "AFW", PINER_SPACE: "PSP", PINORIA: "PNR", PLATFORM: "PLT", SCHOOL: "SCH", TOPPI: "TPP", WORKFORCE: "WFM" };
const allowedFeatureKinds = new Set(["PRODUCT_CAPABILITY", "EXPERIENCE_SLICE", "FOUNDATION", "INTEGRATION_SLICE", "GOVERNANCE", "LEGACY_SNAPSHOT"]);
const referencedDocs = new Set();
const featureById = new Map();

for (const feature of registry.features ?? []) {
  const context = feature.featureId ?? "<missing-feature-id>";
  for (const field of ["featureCode", "featureId", "domain", "title", "specPath", "specStatus", "implementationStatus", "governanceMode", "foundationReviewStatus", "readinessStatus", "handoffStatus", "featureKind"]) {
    if (feature[field] === undefined || feature[field] === null || feature[field] === "") fail(`${context}: missing registry field ${field}`);
  }
  if (ids.has(feature.featureId)) fail(`${context}: duplicate featureId`);
  ids.add(feature.featureId);
  if (codes.has(feature.featureCode)) fail(`${context}: duplicate featureCode ${feature.featureCode}`);
  codes.add(feature.featureCode);
  const expectedPrefix = domainPrefixes[feature.domain];
  if (!expectedPrefix) fail(`${context}: unsupported domain ${feature.domain}`);
  if (!/^[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(feature.featureCode)) fail(`${context}: invalid featureCode ${feature.featureCode}`);
  else if (expectedPrefix && !feature.featureCode.startsWith(`${expectedPrefix}-`)) fail(`${context}: featureCode ${feature.featureCode} must use ${expectedPrefix}- prefix for ${feature.domain}`);
  if (!allowedFeatureKinds.has(feature.featureKind)) fail(`${context}: unsupported featureKind ${feature.featureKind}`);
  if (feature.featureKind === "LEGACY_SNAPSHOT" && feature.readinessStatus !== "RECONSTRUCTED_ONLY") fail(`${context}: LEGACY_SNAPSHOT must be RECONSTRUCTED_ONLY`);
  if (feature.featureKind === "INTEGRATION_SLICE" && (feature.dependencies ?? []).length === 0) fail(`${context}: INTEGRATION_SLICE must name composed dependencies`);
  for (const error of validateFeatureReleasePolicy(feature, releaseRiskPolicy)) fail(`${context}: ${error}`);
  featureById.set(feature.featureId, feature);

  referencedDocs.add(feature.specPath);
  for (const path of feature.supplementalPaths ?? []) referencedDocs.add(path);
  if (feature.handoffPath) referencedDocs.add(feature.handoffPath);

  const spec = requireFrontmatter(feature.specPath, {
    title: feature.title,
    feature_kind: feature.featureKind,
    spec_status: feature.specStatus,
    implementation_status: feature.implementationStatus,
    canonical_repo: "pino-core"
  }, context);

  for (const path of feature.supplementalPaths ?? []) {
    requirePath(path, `${context} supplement`);
    const supplement = parseFrontmatter(repoPath(path));
    if (supplement && !supplement.values.spec_status) fail(`${context}: supplement ${path} missing spec_status`);
  }

  if (feature.governanceMode === "STANDARD_V1") {
    if (feature.specStatus !== "APPROVED") fail(`${context}: STANDARD_V1 canonical feature must be APPROVED`);
    if (!["COMPLETE", "INHERITED_COMPLETE"].includes(feature.foundationReviewStatus)) {
      fail(`${context}: approved STANDARD_V1 feature must have completed foundation review`);
    }
    if (!Array.isArray(feature.foundationReviewEvidence) || feature.foundationReviewEvidence.length === 0) {
      fail(`${context}: completed foundation review requires evidence paths`);
    }
  }

  for (const evidence of feature.foundationReviewEvidence ?? []) requirePath(evidence, `${context} foundation evidence`);

  if (feature.readinessStatus === "READY_FOR_IMPLEMENTATION") {
    if (feature.specStatus !== "APPROVED") fail(`${context}: READY_FOR_IMPLEMENTATION requires APPROVED spec`);
    if (feature.handoffStatus !== "READY_FOR_IMPLEMENTATION") fail(`${context}: READY_FOR_IMPLEMENTATION readiness requires READY_FOR_IMPLEMENTATION handoff`);
  }
  if (feature.handoffStatus === "BLOCKED_BY_PREREQUISITES" && (feature.dependencies ?? []).length === 0) {
    fail(`${context}: blocked handoff must name dependencies`);
  }
  if (["PROD_READY", "LIVE"].includes(feature.readinessStatus)) {
    if (feature.specStatus !== "APPROVED" || feature.implementationStatus !== "IMPLEMENTED") {
      fail(`${context}: ${feature.readinessStatus} requires APPROVED + IMPLEMENTED`);
    }
    if (!feature.validationEvidencePath) fail(`${context}: ${feature.readinessStatus} requires validationEvidencePath`);
  }

  verifyHandoff(feature);
}

const retiredIds = new Set();
const retiredCodes = new Set();
for (const feature of retiredRegistry.retiredFeatures ?? []) {
  const context = feature.featureId ?? "<missing-retired-feature-id>";
  for (const field of ["featureCode", "featureId", "domain", "title", "formerFeatureKind", "formerSpecStatus", "formerImplementationStatus", "formerReadinessStatus", "specPath", "retiredOn", "retirementReason"]) {
    if (feature[field] === undefined || feature[field] === null || feature[field] === "") fail(`${context}: missing retired registry field ${field}`);
  }
  if (ids.has(feature.featureId)) fail(`${context}: retired featureId is reused by active registry`);
  if (codes.has(feature.featureCode)) fail(`${context}: retired featureCode ${feature.featureCode} is reused by active registry`);
  if (retiredIds.has(feature.featureId)) fail(`${context}: duplicate retired featureId`);
  if (retiredCodes.has(feature.featureCode)) fail(`${context}: duplicate retired featureCode ${feature.featureCode}`);
  retiredIds.add(feature.featureId);
  retiredCodes.add(feature.featureCode);
  requirePath(feature.specPath, `${context} retired spec`);
  referencedDocs.add(feature.specPath);
  for (const path of feature.supplementalPaths ?? []) { requirePath(path, `${context} retired supplement`); referencedDocs.add(path); }
  if (!Array.isArray(feature.successorFeatureIds) || feature.successorFeatureIds.length === 0) fail(`${context}: retired feature must name at least one active successor`);
  for (const successorId of feature.successorFeatureIds ?? []) {
    if (!featureById.has(successorId)) fail(`${context}: unknown active successor ${successorId}`);
  }
}

for (const feature of registry.features ?? []) {
  const relationIds = [feature.scopeParentFeatureId, ...(feature.supersededByFeatureIds ?? []), ...(feature.overlapsWithFeatureIds ?? [])].filter(Boolean);
  for (const relationId of relationIds) {
    if (relationId === feature.featureId) fail(`${feature.featureId}: scope relationship cannot reference itself`);
    else if (!featureById.has(relationId)) fail(`${feature.featureId}: unknown scope relationship ${relationId}`);
  }
  if (feature.specStatus === "SUPERSEDED" && !(feature.supersededByFeatureIds?.length) && !feature.scopeNote) {
    fail(`${feature.featureId}: SUPERSEDED feature must name supersededByFeatureIds or explain no one-to-one replacement in scopeNote`);
  }
  for (const overlapId of feature.overlapsWithFeatureIds ?? []) {
    const peer = featureById.get(overlapId);
    if (peer && !(peer.overlapsWithFeatureIds ?? []).includes(feature.featureId)) fail(`${feature.featureId}: overlap with ${overlapId} must be symmetric`);
  }
  for (const dependency of feature.dependencies ?? []) {
    if (!dependency?.featureId || !featureById.has(dependency.featureId)) {
      fail(`${feature.featureId}: unknown dependency ${dependency?.featureId ?? "<missing>"}`);
    }
  }
}

const materialRoots = ["docs/features/approved", "docs/features/current", "docs/features/proposals"];
for (const rootPath of materialRoots) {
  for (const absolute of listMarkdown(repoPath(rootPath))) {
    const path = relative(root, absolute).replaceAll("\\", "/");
    if (!referencedDocs.has(path)) fail(`Unregistered material feature document: ${path}`);
  }
}

if (existsSync(localConfigPath)) {
  const local = readJson(localConfigPath);
  for (const draft of local.drafts ?? []) {
    if (draft.featureId) {
      if (!featureById.has(draft.featureId)) fail(`PINO Local draft ${draft.key}: unknown featureId ${draft.featureId}`);
    } else if (!draft.governanceExemptReason) {
      fail(`PINO Local draft ${draft.key}: missing featureId or governanceExemptReason`);
    }
  }
}

const generatedIndex = generateIndex(registry);
if (writeIndex) {
  writeFileSync(indexPath, generatedIndex, "utf8");
  console.log(`Updated ${relative(root, indexPath)}`);
} else if (!existsSync(indexPath)) {
  fail("docs/features/INDEX.md is missing; run npm run features:index");
} else {
  const existing = readFileSync(indexPath, "utf8");
  if (existing !== generatedIndex) fail("docs/features/INDEX.md is stale; run npm run features:index");
}

if (errors.length) {
  console.error("Feature governance verification failed:\n");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Feature governance verified: ${registry.features.length} registered features.`);
