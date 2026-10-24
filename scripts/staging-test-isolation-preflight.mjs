#!/usr/bin/env node
/**
 * PAP-971: fail-closed STATIC admission for staging automated tests.
 * This script makes no network requests, sends nothing and writes nothing.
 * Metadata-only approval does not prove runtime ACL, code-level egress or data safety.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CORE = "pino-core-staging";
const TEAM = "pino-team-os-staging";
const WEB = "pino-web-staging";
// Pin audited resource identity outside the untrusted snapshot itself.
const PINNED_STAGE_D1_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const EXPECTED = [CORE, TEAM, WEB];
const BAD_NAME = /(?:SPEEDSMS|ZALO|TWILIO|SENDGRID|MAILGUN|SMTP|PAYMENT|STRIPE|WEBHOOK|NOTIFY|NOTIFICATION|SMS_|EMAIL_SENDER)/i;

function bindingIdentity(binding) {
  if (binding.type === "d1") return binding.id ?? binding.database_id;
  if (binding.type === "r2_bucket") return binding.bucket_name;
  if (binding.type === "service") return binding.service;
  return undefined;
}

export function assessStagingTestAdmission(snapshot, { mode = "read" } = {}) {
  if (!["read", "write"].includes(mode)) throw new Error("mode must be read or write");
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.workers) ||
      typeof snapshot.observedAt !== "string" || !Number.isFinite(Date.parse(snapshot.observedAt))) {
    throw new Error("snapshot workers and observedAt provenance required");
  }
  const expectedDbId = snapshot.expectedStagingD1Id;
  if (typeof expectedDbId !== "string" || expectedDbId !== PINNED_STAGE_D1_ID) {
    throw new Error("expectedStagingD1Id must match pinned audited staging D1 identity");
  }
  const errors = [], outboundRisks = [], details = [];
  const workers = new Map();
  for (const worker of snapshot.workers) {
    if (!worker || typeof worker.name !== "string" || !Array.isArray(worker.bindings) ||
        workers.has(worker.name)) {
      errors.push("MALFORMED_OR_DUPLICATE_WORKER"); continue;
    }
    workers.set(worker.name, worker);
  }
  for (const workerName of EXPECTED) {
    const w = workers.get(workerName);
    if (!w) { errors.push("MISSING_WORKER:" + workerName); continue; }
    const seenBindings = new Set();
    for (const binding of w.bindings) {
      if (!binding || typeof binding.name !== "string" || typeof binding.type !== "string" ||
          !binding.name.length || seenBindings.has(binding.name)) {
        errors.push("INVALID_OR_DUPLICATE_BINDING:" + workerName);
        continue;
      }
      seenBindings.add(binding.name);
      const id = bindingIdentity(binding);
      if (binding.type === "d1") {
        if (workerName !== CORE || binding.name !== "DB" || id !== expectedDbId) {
          errors.push("UNEXPECTED_D1:" + workerName + ":" + binding.name);
        }
      }
      if (binding.type === "r2_bucket") {
        if (workerName !== CORE || typeof id !== "string" || !id.endsWith("-staging") ||
            /\bprod(?:uction)?\b/i.test(id)) {
          errors.push("UNSAFE_R2:" + workerName + ":" + binding.name);
        }
      }
      if (binding.type === "service") {
        // Internal evaluator services may be reused, but Core-bound service aliases
        // must NEVER reach production or unknown Core targets.
        if (/CORE|LEARNING|WORKFORCE|STAFF_REGISTRATION|STAFF_PASSWORD|PINORIA_TV|PINO_TV/i.test(binding.name) &&
            id !== CORE) {
          errors.push("UNSAFE_CORE_SERVICE:" + workerName + ":" + binding.name);
        }
        if (id === "pino-core" || /-prod(?:uction)?$/i.test(String(id))) {
          errors.push("PRODUCTION_SERVICE:" + workerName + ":" + binding.name);
        }
      }
      if (binding.type === "send_email" || BAD_NAME.test(binding.name)) {
        outboundRisks.push(workerName + ":" + binding.name + ":" + binding.type);
      }
      if (binding.type === "plain_text" && binding.name === "APP_ENV" && binding.text !== "staging") {
        errors.push("INVALID_APP_ENV:" + workerName);
      }
    }
    details.push({ worker: workerName, d1Bindings: w.bindings.filter(b => b.type === "d1").length,
      serviceBindings: w.bindings.filter(b => b.type === "service").length,
      r2Bindings: w.bindings.filter(b => b.type === "r2_bucket").length });
  }
  const core = workers.get(CORE);
  if (core && !core.bindings.some(b => b.type === "d1" && b.name === "DB" &&
      bindingIdentity(b) === expectedDbId)) errors.push("CORE_STAGING_DB_MISSING");
  for (const [workerName, required] of [
    [TEAM, ["PINO_CORE", "PINO_BO_CORE"]],
    [WEB, ["PINO_CORE_PUBLIC"]]
  ]) {
    const w = workers.get(workerName);
    for (const name of required) {
      if (w && !w.bindings.some(b => b.type === "service" &&
          b.name === name && bindingIdentity(b) === CORE)) {
        errors.push("REQUIRED_STAGE_SERVICE_MISSING:" + workerName + ":" + name);
      }
    }
  }
  const environmentSafe = errors.length === 0;
  const outboundSafe = outboundRisks.length === 0;
  // A green static admission is only necessary, never sufficient: runtime role,
  // traffic and suppression checks need independent evidence before write testing.
  return {
    policy: "PAP-971_STAGING_TEST_STATIC_ADMISSION_V1",
    observedAt: snapshot.observedAt, mode,
    environmentSafe, outboundSafe,
    status: !environmentSafe ? "HOLD_ENVIRONMENT" :
      (mode === "write" && !outboundSafe) ? "HOLD_OUTBOUND" : "STATIC_PRECHECK_ONLY",
    errors: [...new Set(errors)].sort(),
    outboundRisks: [...new Set(outboundRisks)].sort(),
    workers: details,
    requiresRuntimeAndAclProof: true,
    writeTestAuthorized: false,
    productionMutation: false
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 3 || args[0] !== "--snapshot") {
    throw new Error("usage: node staging-test-isolation-preflight.mjs --snapshot path.json read|write");
  }
  const snapshot = JSON.parse(readFileSync(resolve(args[1]), "utf8"));
  const result = assessStagingTestAdmission(snapshot, { mode: args[2] });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (result.status !== "STATIC_PRECHECK_ONLY") process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    process.stderr.write("PAP-971 static preflight: " + error.message + "\n");
    process.exitCode = 1;
  }
}
