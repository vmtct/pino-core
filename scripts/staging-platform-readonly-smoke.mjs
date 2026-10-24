#!/usr/bin/env node
/**
 * PAP-972 - independent staging READ-ONLY observation.
 * Fixed Cloudflare API endpoint; three Workers GETs, three deployments GETs,
 * two hard-coded SELECTs against pinned staging D1. No Worker HTTP login or E2E.
 */
import { readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ACCOUNT = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const DB = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CORE = "pino-core-staging";
const TEAM = "pino-team-os-staging";
const WEB = "pino-web-staging";
const WORKERS = [CORE, TEAM, WEB];
const PREFIX = "https://api.cloudflare.com/client/v4/accounts/" + ACCOUNT;
const DB_QUERIES = Object.freeze([
  "SELECT name FROM d1_migrations ORDER BY id",
  "SELECT * FROM pragma_foreign_key_check LIMIT 1"
]);

function responseResult(envelope) {
  if (!envelope || envelope.success !== true || envelope.result == null) {
    throw Error("CLOUDFLARE_ENVELOPE_REJECTED");
  }
  return envelope.result;
}

export function assessReadOnlyStagingReceipt(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.workers) ||
      !Array.isArray(input.sourceMigrations) || !Array.isArray(input.ledgerNames)) {
    throw Error("RECEIPT_INPUT_INVALID");
  }
  const holds = [], warnings = [], checks = [];
  const byName = new Map();
  for (const worker of input.workers) {
    if (!worker || !WORKERS.includes(worker.name) || byName.has(worker.name) ||
        !Array.isArray(worker.bindings) || !Array.isArray(worker.deployments)) {
      holds.push("WORKER_INVENTORY_INVALID");
      continue;
    }
    byName.set(worker.name, worker);
  }
  for (const name of WORKERS) {
    const worker = byName.get(name);
    if (!worker) { holds.push("WORKER_MISSING:" + name); continue; }
    const deps = worker.deployments;
    const current = deps[0];
    const versions = Array.isArray(current?.versions) ? current.versions : [];
    const active = versions.filter(v => Number(v.percentage) > 0);
    if (active.length === 0 || active.reduce((s,v)=>s + Number(v.percentage),0) !== 100 ||
        active.some(v => typeof v.version_id !== "string" || !/^[a-f0-9-]{36}$/i.test(v.version_id))) {
      holds.push("ACTIVE_DEPLOYMENT_INVALID:" + name);
    }
    const bindings = worker.bindings;
    if (bindings.some(b => b.type === "d1" && (name !== CORE || b.name !== "DB" || b.id !== DB))) {
      holds.push("UNEXPECTED_D1_BINDING:" + name);
    }
    if (name === CORE && !bindings.some(b => b.type === "d1" && b.name === "DB" && b.id === DB)) {
      holds.push("CORE_STAGING_D1_MISSING");
    }
    if (bindings.some(b => b.type === "r2_bucket" && (name !== CORE ||
        typeof b.bucket_name !== "string" || !b.bucket_name.endsWith("-staging")))) {
      holds.push("UNEXPECTED_R2_BINDING:" + name);
    }
    for (const b of bindings.filter(b => b.type === "service")) {
      if (b.service === "pino-core" || /-prod(?:uction)?$/i.test(String(b.service))) {
        holds.push("PRODUCTION_SERVICE_BOUND:" + name + ":" + b.name);
      }
      if (/CORE|LEARNING|WORKFORCE|PINORIA_TV|STAFF_PASSWORD|STAFF_REGISTRATION/i.test(b.name) &&
          b.service !== CORE) {
        holds.push("CORE_BRIDGE_MISROUTED:" + name + ":" + b.name);
      }
    }
    if (name === TEAM && !bindings.some(b => b.name === "PINO_CORE" &&
        b.type === "service" && b.service === CORE)) holds.push("TEAM_CORE_BRIDGE_MISSING");
    if (name === WEB && !bindings.some(b => b.name === "PINO_CORE_PUBLIC" &&
        b.type === "service" && b.service === CORE)) holds.push("WEB_CORE_BRIDGE_MISSING");
    if (bindings.some(b => b.type === "send_email" ||
        /SPEEDSMS|ZALO.*SECRET|PAYMENT|STRIPE/i.test(b.name))) {
      warnings.push("OUTBOUND_CAPABILITY_PRESENT:" + name);
    }
    checks.push({
      worker: name,
      deploymentId: typeof current?.id === "string" ? current.id : null,
      activeVersions: active.map(v => ({ versionId: v.version_id, percentage: v.percentage })),
      sourceSha: "UNVERIFIED",
      bindingCount: bindings.length
    });
  }
  const ledger = input.ledgerNames;
  const source = input.sourceMigrations;
  const valid = name => typeof name === "string" && /^\d{4}_.+\.sql$/.test(name);
  if (ledger.some(n => !valid(n)) || source.some(n => !valid(n)) ||
      new Set(ledger).size !== ledger.length || new Set(source).size !== source.length) {
    holds.push("MIGRATION_LEDGER_INVALID");
  }
  const applied = new Set(ledger);
  const candidate = new Set(source);
  const missingFromStaging = source.filter(n => !applied.has(n)).sort();
  const unknownInStaging = ledger.filter(n => !candidate.has(n)).sort();
  if (missingFromStaging.length) warnings.push("STAGING_SCHEMA_PENDING");
  if (unknownInStaging.length) holds.push("MIGRATIONS_UNKNOWN_IN_SOURCE");
  if (input.fkQueryRowCount == null) holds.push("FK_CHECK_NOT_EXECUTED");
  else if (input.fkQueryRowCount !== 0) holds.push("FK_CONSTRAINT_VIOLATIONS");
  return {
    contract: "PAP972_STAGING_READONLY_OBSERVATION_V1",
    observedAt: input.observedAt,
    environment: "staging",
    d1: { databaseId: DB, migrationRows: ledger.length, sourceMigrations: source.length,
      pendingMigrationNames: missingFromStaging, unknownMigrationNames: unknownInStaging,
      foreignKeyCheck: input.fkQueryRowCount === 0 ? "ZERO_ROWS" : "NOT_PASSED" },
    serving: checks,
    holds: [...new Set(holds)].sort(),
    warnings: [...new Set(warnings)].sort(),
    status: holds.length ? "HOLD" : "OBSERVED_WITHOUT_RUNTIME_ACCEPTANCE",
    scope: {
      schemaParityGate: false, runtimeAclTested: false, writeTestAuthorized: false,
      fullBrowserE2E: false, productionMutation: false
    }
  };
}

export async function collectReadOnlyStagingReceipt({ token, d1Token, fetchImpl = fetch, observedAt = new Date().toISOString(), sourceMigrations }) {
  if (!token || typeof token !== "string") throw Error("CLOUDFLARE_API_TOKEN_MISSING");
  if (!d1Token || typeof d1Token !== "string") throw Error("D1_STAGING_READ_TOKEN_MISSING");
  async function api(path, sql) {
    const response = await fetchImpl(PREFIX + path, {
      method: sql ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + (sql ? d1Token : token),
        "Content-Type": "application/json"
      },
      ...(sql ? { body: JSON.stringify({ sql }) } : {})
    });
    if (!response.ok) throw Error("CLOUDFLARE_READONLY_HTTP_" + response.status);
    return responseResult(await response.json());
  }
  const workers = [];
  for (const name of WORKERS) {
    const settings = await api("/workers/scripts/" + name + "/settings");
    const deployment = await api("/workers/scripts/" + name + "/deployments");
    workers.push({
      name, bindings: (settings.bindings || []).map(b => {
        const v = {name:b.name, type:b.type};
        if (b.type === "d1") v.id = b.id;
        if (b.type === "r2_bucket") v.bucket_name = b.bucket_name;
        if (b.type === "service") v.service = b.service;
        return v;
      }),
      deployments: deployment.deployments
    });
  }
  const all = [];
  for (const sql of DB_QUERIES) {
    const result = await api("/d1/database/" + DB + "/query", sql);
    if (!Array.isArray(result) || !Array.isArray(result[0]?.results)) {
      throw Error("D1_READONLY_RESULT_INVALID");
    }
    all.push(result[0].results);
  }
  const ledgerNames = all[0].map(row => row?.name);
  return assessReadOnlyStagingReceipt({
    observedAt, workers, ledgerNames, sourceMigrations,
    fkQueryRowCount: all[1].length
  });
}

async function main() {
  const args = process.argv.slice(2);
  const out = args.indexOf("--output");
  if (out < 0 || !args[out + 1]) throw Error("Usage: node staging-platform-readonly-smoke.mjs --output <path>");
  const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
  const sourceMigrations = readdirSync(resolve(root, "migrations"))
    .filter(f => /^\d{4}_.+\.sql$/.test(f)).sort();
  let report;
  try {
    report = await collectReadOnlyStagingReceipt({
      token: process.env.CLOUDFLARE_API_TOKEN,
      d1Token: process.env.CLOUDFLARE_D1_STAGING_READ_TOKEN,
      sourceMigrations
    });
  } catch (e) {
    // Fail closed and include no API response bodies or token in logs.
    report = { contract: "PAP972_STAGING_READONLY_OBSERVATION_V1",
      environment: "staging", status: "HOLD",
      holds: [String(e.message).replace(/[^A-Z0-9_]/g, "_").slice(0,96)],
      scope: { writeTestAuthorized:false, productionMutation:false, runtimeAclTested:false } };
  }
  const target = resolve(args[out + 1]);
  writeFileSync(target, JSON.stringify(report, null, 2) + "\n");
  process.stdout.write(JSON.stringify({ status: report.status,
    holds: report.holds, warnings: report.warnings ?? [],
    artifact: "staging-readonly-receipt.json", productionMutation:false }) + "\n");
  if (report.status === "HOLD") process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { process.stderr.write("PAP972_UNEXPECTED_ERROR:" + e.name + "\n"); process.exitCode = 1; });
}
