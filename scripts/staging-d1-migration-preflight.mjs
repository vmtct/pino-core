#!/usr/bin/env node
/**
 * PAP-969: offline, read-only comparison of migration ledgers and optional
 * SQLite schema snapshots. NEVER connects to D1 or applies migrations.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MIGRATION_RE = /^\d{4}_.+\.sql$/;

function namesFromLedger(snapshot, label) {
  if (!snapshot || !Array.isArray(snapshot.applied)) {
    throw new Error(label + ": snapshot.applied must be an array");
  }
  if (!snapshot.database || !snapshot.observedAt) {
    throw new Error(label + ": database and observedAt provenance are required");
  }
  const names = snapshot.applied.map((entry) =>
    typeof entry === "string" ? entry : entry?.name
  );
  if (names.some((name) => typeof name !== "string" || !MIGRATION_RE.test(name))) {
    throw new Error(label + ": invalid migration name");
  }
  if (new Set(names).size !== names.length) {
    throw new Error(label + ": duplicate migration name");
  }
  return names;
}

function schemaMap(snapshot, label) {
  if (snapshot.schemaObjects === undefined) return null;
  if (!Array.isArray(snapshot.schemaObjects)) {
    throw new Error(label + ": schemaObjects must be an array when supplied");
  }
  const entries = snapshot.schemaObjects.map((obj) => {
    if (!obj || !["table", "index", "trigger", "view"].includes(obj.type) ||
        typeof obj.name !== "string" || typeof obj.sql !== "string") {
      throw new Error(label + ": invalid schema object");
    }
    return [obj.type + ":" + obj.name, obj.sql];
  });
  const result = new Map(entries);
  if (result.size !== entries.length) throw new Error(label + ": duplicate schema object");
  return result;
}

export function compareMigrationSnapshots({ sourceMigrations, staging, production }) {
  if (!Array.isArray(sourceMigrations) || sourceMigrations.some((x) => !MIGRATION_RE.test(x))) {
    throw new Error("sourceMigrations must be valid SQL filenames");
  }
  if (new Set(sourceMigrations).size !== sourceMigrations.length) {
    throw new Error("sourceMigrations has duplicates");
  }
  const source = [...sourceMigrations].sort();
  const stage = namesFromLedger(staging, "staging");
  const prod = namesFromLedger(production, "production");
  if (staging.database === production.database) {
    throw new Error("staging and production database provenance must be different");
  }
  const stageSet = new Set(stage), prodSet = new Set(prod), sourceSet = new Set(source);
  const missingOnStaging = source.filter((x) => !stageSet.has(x));
  const missingOnProduction = source.filter((x) => !prodSet.has(x));
  const productionAhead = prod.filter((x) => !stageSet.has(x)).sort();
  const stagingAhead = stage.filter((x) => !prodSet.has(x)).sort();
  const unknownOnStaging = stage.filter((x) => !sourceSet.has(x)).sort();
  const unknownOnProduction = prod.filter((x) => !sourceSet.has(x)).sort();
  const stSchema = schemaMap(staging, "staging");
  const prSchema = schemaMap(production, "production");
  let schemaDelta = null;
  if (stSchema && prSchema) {
    const stOnly = [...stSchema.keys()].filter((x) => !prSchema.has(x)).sort();
    const prOnly = [...prSchema.keys()].filter((x) => !stSchema.has(x)).sort();
    const definitionsDiffer = [...stSchema.keys()].filter(
      (x) => prSchema.has(x) && stSchema.get(x) !== prSchema.get(x)
    ).sort();
    schemaDelta = { stagingOnly: stOnly, productionOnly: prOnly, definitionsDiffer };
  }
  const fk = staging.foreignKeyViolationCount;
  if (fk !== undefined && (!Number.isInteger(fk) || fk < 0)) {
    throw new Error("staging.foreignKeyViolationCount must be nonnegative integer");
  }
  const drift = missingOnStaging.length > 0 || stagingAhead.length > 0 ||
    unknownOnStaging.length > 0 || unknownOnProduction.length > 0 ||
    (schemaDelta !== null && (
      schemaDelta.stagingOnly.length > 0 || schemaDelta.productionOnly.length > 0 ||
      schemaDelta.definitionsDiffer.length > 0
    ));
  return {
    audit: "PAP-969 read-only offline migration comparison",
    observedAt: { staging: staging.observedAt, production: production.observedAt },
    databases: { staging: staging.database, production: production.database },
    counts: {
      source: source.length,
      stagingApplied: stage.length,
      productionApplied: prod.length,
      missingOnStaging: missingOnStaging.length,
      missingOnProduction: missingOnProduction.length
    },
    migrationDelta: {
      missingOnStaging, missingOnProduction, productionAhead, stagingAhead,
      unknownOnStaging, unknownOnProduction
    },
    schemaDelta,
    foreignKeyCheck: fk === undefined ? "NOT_PROVIDED" : (fk === 0 ? "ZERO_ROWS" : "VIOLATIONS"),
    verdict: drift ? "DRIFT_REQUIRES_RECONCILIATION" : "LEDGER_PARITY_OBSERVED",
    migrationAuthorized: false,
    productionMutation: false
  };
}

function argumentValue(args, flag) {
  const at = args.indexOf(flag);
  if (at < 0 || !args[at + 1]) throw new Error("missing argument " + flag);
  return args[at + 1];
}

function main() {
  const args = process.argv.slice(2);
  const migrationDir = resolve(argumentValue(args, "--migrations"));
  const staging = JSON.parse(readFileSync(resolve(argumentValue(args, "--staging")), "utf8"));
  const production = JSON.parse(readFileSync(resolve(argumentValue(args, "--production")), "utf8"));
  const sourceMigrations = readdirSync(migrationDir).filter((name) => MIGRATION_RE.test(name));
  const result = compareMigrationSnapshots({ sourceMigrations, staging, production });
  const output = JSON.stringify(result, null, 2) + "\n";
  const to = args.indexOf("--output");
  if (to !== -1) {
    if (!args[to + 1]) throw new Error("--output needs a destination path");
    writeFileSync(resolve(args[to + 1]), output);
  }
  process.stdout.write(output);
  if (result.verdict !== "LEDGER_PARITY_OBSERVED" || result.foreignKeyCheck !== "ZERO_ROWS") {
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    process.stderr.write("PAP-969 preflight error: " + error.message + "\n");
    process.exitCode = 1;
  }
}
