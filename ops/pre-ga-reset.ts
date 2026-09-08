import { createD1RestDatabase } from "./d1-rest-database";
import { INITIAL_CENTER_MEANING, ensureInitialCenter, matchesInitialCenterMeaning } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";

export type ResetEnvironment = "staging" | "production";
export interface SchemaRow { type: string; name: string; tbl_name: string }

const CONFIG_PATHS: Record<ResetEnvironment, string> = {
  staging: "ops/wrangler.pre-ga-staging-reset.jsonc",
  production: "ops/wrangler.pre-ga-production-reset.jsonc",
};

const RESET_TARGETS: Record<ResetEnvironment, { databaseName: string; databaseId: string }> = {
  staging: {
    databaseName: "pino-core-staging",
    databaseId: "a1eb92f1-66b8-4f03-a01b-73dfec1480f4",
  },
  production: {
    databaseName: "pino-core-prod",
    databaseId: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
  },
};

export function resetConfigPath(environment: ResetEnvironment): string {
  return CONFIG_PATHS[environment];
}

const SYSTEM_PREFIXES = ["sqlite_", "_cf_"] as const;

export function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

export function isSystemSchemaName(name: string): boolean {
  return SYSTEM_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function byName(a: SchemaRow, b: SchemaRow): number {
  return a.name.localeCompare(b.name);
}

export function buildSchemaWipeStatements(rows: SchemaRow[]): string[] {
  const userRows = rows.filter((row) => !isSystemSchemaName(row.name));
  const unsupported = userRows.filter((row) => !["table", "view", "index", "trigger"].includes(row.type));
  if (unsupported.length) {
    const names = unsupported.map((row) => `${row.type}:${row.name}`).join(",");
    throw new Error(`PRE_GA_RESET_UNSUPPORTED_SCHEMA_OBJECT:${names}`);
  }

  const views = userRows.filter((row) => row.type === "view").sort(byName);
  const tables = userRows.filter((row) => row.type === "table").sort(byName);
  if (!tables.some((row) => row.name === "d1_migrations")) {
    throw new Error("PRE_GA_RESET_MIGRATION_LEDGER_MISSING");
  }

  return [
    "PRAGMA defer_foreign_keys = on",
    ...views.map((row) => `DROP VIEW IF EXISTS ${quoteIdentifier(row.name)}`),
    ...tables.map((row) => `DROP TABLE IF EXISTS ${quoteIdentifier(row.name)}`),
    "PRAGMA defer_foreign_keys = off",
  ];
}

function createResetDatabase(environment: ResetEnvironment, runtime = process.env): D1Database {
  const expected = RESET_TARGETS[environment];
  const databaseName = String(runtime.D1_DATABASE_NAME ?? "").trim();
  const databaseId = String(runtime.D1_DATABASE_ID ?? "").trim().toLowerCase();
  if (databaseName !== expected.databaseName) throw new Error("PRE_GA_RESET_DATABASE_NAME_MISMATCH");
  if (databaseId !== expected.databaseId) throw new Error("PRE_GA_RESET_DATABASE_ID_MISMATCH");
  return createD1RestDatabase({
    accountId: String(runtime.CLOUDFLARE_ACCOUNT_ID ?? ""),
    databaseId,
    token: String(runtime.CLOUDFLARE_API_TOKEN ?? ""),
  });
}

export async function wipePreGaSchema(
  environment: ResetEnvironment,
  dependencies: { database?: D1Database } = {},
) {
  const db = dependencies.database ?? createResetDatabase(environment);
  const schema = await db.prepare(
    "SELECT type,name,tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name",
  ).all<SchemaRow>();
  const statements = buildSchemaWipeStatements(schema.results);
  await db.batch(statements.map((statement) => db.prepare(statement)));

  const remaining = await db.prepare(
    "SELECT type,name,tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name",
  ).all<SchemaRow>();
  if (remaining.results.length) {
    const names = remaining.results.map((row) => `${row.type}:${row.name}`).join(",");
    throw new Error(`PRE_GA_RESET_SCHEMA_NOT_EMPTY:${names}`);
  }

  return {
    status: "PASS" as const,
    droppedTables: schema.results.filter((row) => row.type === "table" && !isSystemSchemaName(row.name)).length,
    droppedViews: schema.results.filter((row) => row.type === "view" && !isSystemSchemaName(row.name)).length,
  };
}

export async function bootstrapPreGaCenter(
  environment: ResetEnvironment,
  dependencies: { database?: D1Database; now?: Date } = {},
) {
  const db = dependencies.database ?? createResetDatabase(environment);
  const center = await ensureInitialCenter(
    new D1CenterRepository(db),
    dependencies.now ?? new Date(),
  );
  if (!matchesInitialCenterMeaning(center)) {
    throw new Error("PRE_GA_RESET_CENTER_MEANING_DRIFT");
  }
  return {
    result: "PASS" as const,
    centerId: center.id,
    ...INITIAL_CENTER_MEANING,
  };
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file:").href) {
  const command = process.argv[2];
  const environment = process.argv[3];
  const target = environment === "staging" || environment === "production" ? environment : null;
  const run = command === "wipe"
    ? wipePreGaSchema
    : command === "bootstrap-center"
      ? bootstrapPreGaCenter
      : null;

  if (!run || !target) {
    console.error("usage: pre-ga-reset.ts wipe|bootstrap-center staging|production");
    process.exitCode = 2;
  } else {
    run(target).then((result) => console.log(JSON.stringify(result))).catch((error) => {
      console.error(error instanceof Error ? error.message : "PRE_GA_RESET_FAILED");
      process.exitCode = 1;
    });
  }
}
