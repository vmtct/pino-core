import fs from "node:fs";
import path from "node:path";

export const TARGET_HEAD = 80;
export const TARGET_FILENAME = "0080_pinoria_companion_readiness_preprod_hardening.sql";

export function canonicalMigrationChain(files, head = TARGET_HEAD) {
  const selected = files.filter((name) => /^\d{4}_.+\.sql$/.test(name));
  const byNumber = new Map();
  for (const name of selected) {
    const number = Number(name.slice(0, 4));
    if (number < 1 || number > head) continue;
    if (byNumber.has(number)) throw new Error(`Duplicate canonical migration ${String(number).padStart(4, "0")}`);
    byNumber.set(number, name);
  }
  const expected = [];
  for (let id = 1; id <= head; id += 1) {
    const name = byNumber.get(id);
    if (!name) throw new Error(`Canonical migration ${String(id).padStart(4, "0")} is missing`);
    expected.push({ id, name });
  }
  if (expected.at(-1)?.name !== TARGET_FILENAME) {
    throw new Error(`Canonical reset target drift: expected ${TARGET_FILENAME}, got ${expected.at(-1)?.name ?? "missing"}`);
  }
  return expected;
}

export function normalizeRows(payload) {
  const containers = Array.isArray(payload) ? payload : [payload];
  const rows = [];
  for (const item of containers) {
    rows.push(...(item?.results ?? item?.result?.[0]?.results ?? item?.result?.results ?? []));
  }
  return rows;
}

export function verifyPostflightLedger(payload, canonicalFiles) {
  const actual = normalizeRows(payload).map((row) => ({ id: Number(row?.id), name: row?.name }));
  const expected = canonicalMigrationChain(canonicalFiles);
  if (actual.length !== expected.length) {
    throw new Error(`Reset migration ledger row count ${actual.length}, expected ${expected.length}`);
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (actual[i]?.id !== expected[i].id || actual[i]?.name !== expected[i].name) {
      throw new Error(`Reset migration ledger drift at row ${i + 1}: ${actual[i]?.id}:${actual[i]?.name}`);
    }
  }
  return { state: "PASS", head: TARGET_FILENAME, rows: expected.length };
}

export function environmentDatabaseFromConfig(config, environment) {
  if (environment !== "staging" && environment !== "production") {
    throw new Error("Reset environment must be staging or production");
  }
  const databases = config?.env?.[environment]?.d1_databases;
  if (!Array.isArray(databases) || databases.length !== 1) {
    throw new Error(`Canonical ${environment} config must contain exactly one D1 database`);
  }
  const db = databases[0];
  if (db.binding !== "DB" || typeof db.database_name !== "string" || typeof db.database_id !== "string") {
    throw new Error(`Canonical ${environment} D1 binding is invalid`);
  }
  return db;
}

export function verifyResetConfig(canonical, reset, environment) {
  const canonicalDb = environmentDatabaseFromConfig(canonical, environment);
  const resetDatabases = reset?.d1_databases;
  if (!Array.isArray(resetDatabases) || resetDatabases.length !== 1) {
    throw new Error("Reset config must contain exactly one D1 database");
  }
  const target = resetDatabases[0];
  if (target.binding !== canonicalDb.binding || target.database_name !== canonicalDb.database_name || target.database_id !== canonicalDb.database_id) {
    throw new Error(`Reset config does not match canonical ${environment} D1`);
  }
  if (target.remote !== true) throw new Error("Reset config must use a remote D1 binding");
  for (const forbidden of ["services", "r2_buckets", "kv_namespaces", "queues"]) {
    if (reset[forbidden]) throw new Error(`Reset config must not declare ${forbidden}`);
  }
  return { state: "PASS", environment, databaseName: canonicalDb.database_name, databaseId: canonicalDb.database_id };
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function migrationFiles(dir = "migrations") { return fs.readdirSync(path.resolve(dir)); }

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, arg] = process.argv.slice(2);
  try {
    if (command === "verify-files") {
      const chain = canonicalMigrationChain(migrationFiles(arg ?? "migrations"));
      console.log(JSON.stringify({ state: "PASS", rows: chain.length, head: chain.at(-1)?.name }));
    } else if (command === "verify-config") {
      if (arg !== "staging" && arg !== "production") throw new Error("verify-config requires staging or production");
      console.log(JSON.stringify(verifyResetConfig(
        readJson("wrangler.jsonc"),
        readJson(`ops/wrangler.pre-ga-${arg}-reset.jsonc`),
        arg,
      )));
    } else if (command === "postflight-ledger") {
      if (!arg) throw new Error("ledger JSON file is required");
      console.log(JSON.stringify(verifyPostflightLedger(readJson(arg), migrationFiles())));
    } else {
      throw new Error("usage: verify-files [dir] | verify-config staging|production | postflight-ledger <json>");
    }
  } catch (error) {
    console.error(`PRE_GA_PRODUCTION_RESET_GUARD: FAIL_SAFE ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
