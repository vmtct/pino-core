/** PAP-2484: pure, read-only serving-metadata preflight for Checklist cutover.
 * Trusted callers must obtain fresh provider responses, prove protected run
 * success, ACL/fixture/auth readiness and serialize actual writes separately.
 * This verifier does not authorize, deploy, or mutate anything.
 */
import assert from "node:assert/strict";
import {assertTeamStaffRecoveryMail} from "./pap2931-staff-recovery-mail-metadata.mjs";

const sha = /^[0-9a-f]{40}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const runId = /^[1-9][0-9]*$/;
const coreName = "pino-core-staging";
const stagingDb = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";

function verifyServing(evidence, expected, prefix) {
  assert.ok(expected && sha.test(expected.sourceSha) && uuid.test(expected.versionId) &&
    typeof expected.runId === "string" && runId.test(expected.runId), "Invalid expected serving identity");
  const deployments = evidence?.deployments?.result?.deployments;
  assert.ok(evidence?.deployments?.success === true && Array.isArray(deployments) &&
    deployments.length > 0, "Provider deployment evidence missing");
  const active = deployments[0];
  assert.ok(active?.annotations?.["workers/message"] ===
    `${prefix} sha=${expected.sourceSha} run=${expected.runId}`, "Serving source/run mismatch");
  assert.ok(Array.isArray(active.versions) && active.versions.length === 1 &&
    active.versions[0].version_id === expected.versionId &&
    active.versions[0].percentage === 100, "Serving version is not exact single 100%");
  const version = evidence?.version?.result;
  const bindings = version?.resources?.bindings;
  assert.ok(evidence?.version?.success === true && version.id === expected.versionId &&
    Array.isArray(bindings) && bindings.every(b => b && typeof b.name === "string" && b.name.length > 0) &&
    new Set(bindings.map(b => b.name)).size === bindings.length, "Serving binding metadata invalid");
  return new Map(bindings.map(b => [b.name, b]));
}

function requireText(bindings, name, value) {
  const binding = bindings.get(name);
  assert.ok(binding?.type === "plain_text" && binding.text === value, `Invalid ${name}`);
}

function requireService(bindings, name, entrypoint) {
  const binding = bindings.get(name);
  assert.ok(binding?.type === "service" && binding.service === coreName &&
    binding.entrypoint === entrypoint, `Invalid ${name} service`);
}

export function assertChecklistBridgeSupplier(evidence, expected) {
  const bindings = verifyServing(evidence, expected, "staging");
  requireText(bindings, "APP_ENV", "staging");
  const db = bindings.get("DB");
  assert.ok(db?.type === "d1" && db.id === stagingDb, "Core Staging DB mismatch");
  assert.equal(bindings.get("STAFF_PASSWORD_PEPPER")?.type, "secret_text", "Missing normal Staff password boundary");
  if (bindings.has("CLASS_OPENING_CHECKLIST_MODE")) {
    requireText(bindings, "CLASS_OPENING_CHECKLIST_MODE", "BRIDGE");
  }
  for (const binding of bindings.values()) {
    assert.ok(!(/G4|ONE_NUMBER|AUTH_TEST|TEST_MODE/i.test(binding.name) &&
      binding.type === "plain_text" && binding.text === "true"), "Unsafe Core test mode");
  }
  return expected.versionId;
}

export function assertChecklistTeamCutoverMetadata(coreEvidence, coreExpected, teamEvidence, teamExpected) {
  const supplier = assertChecklistBridgeSupplier(coreEvidence, coreExpected);
  const bindings = verifyServing(teamEvidence, teamExpected, "team-cd-guarded staging");
  requireText(bindings, "APP_ENV", "staging");
  requireText(bindings, "BO_UI_ONLY", "enabled");
  requireText(bindings, "CHECKLIST_M3_RUNTIME", "enabled");
  requireText(bindings, "CHECKLIST_M1_REVIEW", "disabled");
  requireText(bindings, "CHECKLIST_M3_CORE_VERSION_ID", supplier);
  requireService(bindings, "PINO_HO_CHECKLIST_CORE", "HoChecklistControlPlane");
  requireService(bindings, "PINO_BO_CORE", "BoAccessControlPlane");
  requireService(bindings, "PINO_TOS_LEARNING_CORE", "TosLearningControlPlane");
  assertTeamStaffRecoveryMail(bindings);
  for (const binding of bindings.values()) {
    assert.ok(!/BYPASS|INGRESS/.test(binding.name),
      "Unsafe Team Staging binding");
    if (binding.type === "service") assert.equal(binding.service, coreName, "Foreign service target");
  }
  return Object.freeze({ coreVersionId: supplier, teamVersionId: teamExpected.versionId,
    state: "BRIDGE_METADATA_VERIFIED", authorization: "NOT_EVALUATED" });
}

// Pure check of a candidate source configuration, not an activation authority.
// keep_vars means removing a tracked key is not a reliable remote rollback.
const modeKey = "CLASS_OPENING_CHECKLIST_MODE";
export function readStagingMode(config) {
  assert.ok(config && config.keep_vars === true && config.vars?.APP_ENV === "development" &&
    config.env?.staging?.name === coreName && config.env.staging.vars?.APP_ENV === "staging" &&
    config.env?.production?.name === "pino-core" && config.env.production.vars?.APP_ENV === "production",
    "Wrong source environment boundary");
  for (const [name, env] of [["development",config], ...Object.entries(config.env)]) {
    if (name !== "staging") assert.ok(!Object.hasOwn(env.vars ?? {},modeKey), "Non-Staging Checklist mode");
  }
  const db = config.env.staging.d1_databases?.filter(b=>b.binding==="DB");
  assert.ok(db?.length === 1 && db[0].database_name===coreName && db[0].database_id===stagingDb,
    "Wrong source Staging DB");
  const vars = config.env.staging.vars;
  if (!Object.hasOwn(vars,modeKey)) return "BRIDGE";
  const mode = vars[modeKey];
  assert.ok(["BRIDGE","CHECKLIST_V1","HOLD"].includes(mode), "Invalid source Checklist mode");
  return mode;
}

export function assertChecklistStagingModeConfigTransition(before, after, from, to) {
  assert.equal(readStagingMode(before),from,"Unexpected source predecessor mode");
  assert.equal(readStagingMode(after),to,"Unexpected candidate mode");
  assert.ok((from==="BRIDGE" && to==="CHECKLIST_V1") ||
    (from==="CHECKLIST_V1" && ["BRIDGE","HOLD"].includes(to)) || (from==="HOLD" && to==="BRIDGE"),
    "Unsupported Checklist mode transition");
  assert.equal(after.env.staging.vars[modeKey],to,"Explicit Staging mode required");
  const expected = structuredClone(before);
  expected.env.staging.vars[modeKey] = to;
  assert.deepEqual(after,expected,"Unrelated source config mutation");
  return Object.freeze({from,to,environment:"staging",authorization:"NOT_EVALUATED"});
}
