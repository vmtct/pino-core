#!/usr/bin/env node
/**
 * PAP-970 synthetic fixture planning contract for PAP-206 harness consumers.
 * PLAN ONLY: no SQL, HTTP, cloud credentials, migration, seeding or cleanup.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROLES = Object.freeze([
  "student_active", "student_expired", "parent", "staff_founder",
  "staff_manager", "staff_teacher", "staff_assistant", "subscription_active",
  "subscription_paused", "subscription_expired", "running_class",
  "learning_mission", "classroom_diary", "payroll_period", "pinoria_tv_event"
]);
const FIXTURE_TIMESTAMP = BigInt(Date.parse("2026-10-24T00:00:00.000Z"))
  .toString(16).padStart(12, "0");

function stableUuid7(runId, role) {
  const hash = createHash("sha256").update("PAP-970:" + runId + ":" + role).digest("hex");
  return [
    FIXTURE_TIMESTAMP.slice(0, 8), FIXTURE_TIMESTAMP.slice(8, 12),
    "7" + hash.slice(0, 3), "8" + hash.slice(3, 6), hash.slice(6, 18)
  ].join("-");
}

export function planSyntheticStagingFixture(input) {
  if (!input || typeof input !== "object") throw new Error("fixture input missing");
  const { runId, environment, targetKind, sourceSha, owner } = input;
  if (typeof runId !== "string" || !/^[a-z][a-z0-9-]{5,40}$/.test(runId) ||
      runId.endsWith("-") || runId.includes("--")) throw new Error("invalid runId");
  if (environment !== "staging" || targetKind !== "disposable-d1") {
    throw new Error("only isolated disposable staging D1 fixture plans permitted");
  }
  if (typeof sourceSha !== "string" || !/^[a-f0-9]{40}$/i.test(sourceSha)) {
    throw new Error("immutable sourceSha required");
  }
  if (owner !== "PAP-970") throw new Error("PAP-970 ownership required");
  const ids = Object.fromEntries(ROLES.map(role => [role, stableUuid7(runId, role)]));
  return {
    contract: "PAP970_SYNTHETIC_FIXTURE_PLAN_V1",
    runId, environment, targetKind, owner, sourceSha: sourceSha.toLowerCase(),
    namespace: "pap970-" + runId,
    identities: ids,
    syntheticContact: { parentEmail: "parent+" + runId + "@example.invalid" },
    scenarios: [
      { name: "student-no-subscription", student: ids.student_expired, expected: "NO_ACTIVE_SUBSCRIPTION" },
      { name: "student-active-subscription", student: ids.student_active,
        subscription: ids.subscription_active, expected: "ACTIVE" },
      { name: "subscription-paused", subscription: ids.subscription_paused, expected: "PAUSED" },
      { name: "subscription-expired", subscription: ids.subscription_expired, expected: "EXPIRED" },
      { name: "class-with-diary", runningClass: ids.running_class,
        diary: ids.classroom_diary, expected: "LINKED_SYNTHETIC_FIXTURE" },
      { name: "staff-role-acl", actors: [ids.staff_founder, ids.staff_manager,
        ids.staff_teacher, ids.staff_assistant], expected: "ROLE_SPECIFIC" },
      { name: "payroll-readback", period: ids.payroll_period, expected: "SYNTHETIC_ONLY" },
      { name: "pinoria-tv-fallback", event: ids.pinoria_tv_event, expected: "SYNTHETIC_ONLY" }
    ],
    restrictions: {
      dataClass: "SYNTHETIC_NO_REAL_PII",
      outbound: "DENY_EMAIL_SMS_ZALO_PAYMENTS",
      seedPolicy: "NO_SEED_WITHOUT_SEPARATE_EXECUTION_ADMISSION",
      cleanupPolicy: "DESTROY_DISPOSABLE_DB_OR_DOMAIN_COMPENSATION_ONLY",
      protectFounderAcceptanceDataset: true,
      productionMutation: false,
      mutationAuthorized: false,
      noPreProductionE2E: true
    }
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--input") throw new Error("Usage: node staging-fixture-manifest.mjs --input fixture-request.json");
  const input = JSON.parse(readFileSync(resolve(args[1]), "utf8"));
  process.stdout.write(JSON.stringify(planSyntheticStagingFixture(input), null, 2) + "\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    process.stderr.write("PAP970_PLAN_REJECTED:" + error.message + "\n");
    process.exitCode = 1;
  }
}
