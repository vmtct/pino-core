// PAP-2273 · Core migration verification and M3 handoff packet
// Epic PAP-1832 · PNR-IDENTITY; PAP-2211 · Person-linked Piner User keeps this task.
// Staging-only clean reset used to replay the current migration chain after a guarded
// structural migration fails against disposable mock data. Production has no code path.
import { createHash } from "node:crypto";
import { createD1RestDatabase } from "./d1-rest-database";

const STAGING_DATABASE_NAME = "pino-core-staging";
const STAGING_DATABASE_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const SYSTEM_PREFIXES = ["sqlite_", "_cf_"] as const;
const BATCH_SIZE = 50;

export interface StagingResetSchemaRow {
  type: string;
  name: string;
  tbl_name: string;
  sql?: string | null;
}

export interface StagingResetForeignKeyRow {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string | null;
  on_delete: string;
}

export interface StagingResetPlan {
  contract: "PAP2273_STAGING_SCHEMA_RESET_PLAN_V1";
  databaseName: typeof STAGING_DATABASE_NAME;
  databaseId: typeof STAGING_DATABASE_ID;
  schemaObjectCount: number;
  viewCount: number;
  triggerCount: number;
  tableCount: number;
  tableDropOrder: string[];
  statementCount: number;
  planSha256: string;
  productionMutation: false;
}

export function quoteStagingResetIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function isSystemName(name: string): boolean {
  return SYSTEM_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function compareName(a: string, b: string): number {
  return a.localeCompare(b);
}

function childFirstDropOrder(
  tableNames: string[],
  foreignKeysByChild: Record<string, StagingResetForeignKeyRow[]>,
): string[] {
  const canonical = new Map(tableNames.map((name) => [name.toLowerCase(), name]));
  const parentsByChild = new Map(tableNames.map((name) => [name, new Set<string>()]));
  const incomingChildCount = new Map(tableNames.map((name) => [name, 0]));

  for (const child of tableNames) {
    const rows = foreignKeysByChild[child];
    if (!Array.isArray(rows)) throw new Error(`STAGING_RESET_FOREIGN_KEYS_MISSING:${child}`);
    for (const fk of rows) {
      const parent = canonical.get(String(fk.table).toLowerCase());
      if (!parent) {
        if (isSystemName(String(fk.table))) continue;
        throw new Error(`STAGING_RESET_FOREIGN_KEY_TARGET_MISSING:${child}:${fk.table}`);
      }
      const edges = parentsByChild.get(child)!;
      if (!edges.has(parent)) {
        edges.add(parent);
        incomingChildCount.set(parent, incomingChildCount.get(parent)! + 1);
      }
    }
  }

  const ready = tableNames.filter((name) => incomingChildCount.get(name) === 0).sort(compareName);
  const order: string[] = [];
  while (ready.length > 0) {
    const child = ready.shift()!;
    order.push(child);
    for (const parent of [...parentsByChild.get(child)!].sort(compareName)) {
      const remaining = incomingChildCount.get(parent)! - 1;
      incomingChildCount.set(parent, remaining);
      if (remaining === 0) {
        ready.push(parent);
        ready.sort(compareName);
      }
    }
  }
  if (order.length !== tableNames.length) {
    const cycle = tableNames.filter((name) => incomingChildCount.get(name)! > 0).sort(compareName);
    throw new Error(`STAGING_RESET_FOREIGN_KEY_CYCLE:${cycle.join(",")}`);
  }
  return order;
}

export function buildStagingSchemaResetPlan(
  schemaRows: StagingResetSchemaRow[],
  foreignKeysByChild: Record<string, StagingResetForeignKeyRow[]>,
): { plan: StagingResetPlan; statements: string[] } {
  const userRows = schemaRows.filter((row) => !isSystemName(row.name));
  const unsupported = userRows.filter((row) => !["table", "view", "index", "trigger"].includes(row.type));
  if (unsupported.length > 0) {
    throw new Error("STAGING_RESET_UNSUPPORTED_SCHEMA_OBJECT:" +
      unsupported.map((row) => `${row.type}:${row.name}`).sort().join(","));
  }
  const tables = userRows.filter((row) => row.type === "table").sort((a, b) => compareName(a.name, b.name));
  if (!tables.some((row) => row.name.toLowerCase() === "d1_migrations")) {
    throw new Error("STAGING_RESET_MIGRATION_LEDGER_MISSING");
  }
  const virtualTables = tables.filter((row) => /^\s*CREATE\s+VIRTUAL\s+TABLE/i.test(row.sql ?? ""));
  if (virtualTables.length > 0) {
    throw new Error("STAGING_RESET_VIRTUAL_TABLE_UNSUPPORTED:" +
      virtualTables.map((row) => row.name).sort().join(","));
  }

  const tableDropOrder = childFirstDropOrder(tables.map((row) => row.name), foreignKeysByChild);
  const views = userRows.filter((row) => row.type === "view").sort((a, b) => compareName(a.name, b.name));
  const triggers = userRows.filter((row) => row.type === "trigger").sort((a, b) => compareName(a.name, b.name));
  const statements = [
    ...views.map((row) => `DROP VIEW IF EXISTS ${quoteStagingResetIdentifier(row.name)}`),
    ...triggers.map((row) => `DROP TRIGGER IF EXISTS ${quoteStagingResetIdentifier(row.name)}`),
    ...tableDropOrder.map((name) => `DROP TABLE IF EXISTS ${quoteStagingResetIdentifier(name)}`),
  ];
  const manifest = JSON.stringify({
    schema: userRows.map(({ type, name, tbl_name, sql }) => ({ type, name, tbl_name, sql })).sort((a, b) =>
      a.type.localeCompare(b.type) || a.name.localeCompare(b.name)),
    foreignKeys: Object.fromEntries(Object.entries(foreignKeysByChild).sort(([a], [b]) => a.localeCompare(b))),
    statements,
  });
  const plan: StagingResetPlan = {
    contract: "PAP2273_STAGING_SCHEMA_RESET_PLAN_V1",
    databaseName: STAGING_DATABASE_NAME,
    databaseId: STAGING_DATABASE_ID,
    schemaObjectCount: userRows.length,
    viewCount: views.length,
    triggerCount: triggers.length,
    tableCount: tables.length,
    tableDropOrder,
    statementCount: statements.length,
    planSha256: createHash("sha256").update(manifest).digest("hex"),
    productionMutation: false,
  };
  return { plan, statements };
}

function stagingDatabase(runtime: NodeJS.ProcessEnv): D1Database {
  if (runtime.CORE_RESET_ENVIRONMENT !== "staging") {
    throw new Error("STAGING_RESET_ENVIRONMENT_MUST_BE_STAGING");
  }
  if (String(runtime.D1_DATABASE_NAME ?? "").trim() !== STAGING_DATABASE_NAME) {
    throw new Error("STAGING_RESET_DATABASE_NAME_MISMATCH");
  }
  if (String(runtime.D1_DATABASE_ID ?? "").trim().toLowerCase() !== STAGING_DATABASE_ID) {
    throw new Error("STAGING_RESET_DATABASE_ID_MISMATCH");
  }
  return createD1RestDatabase({
    accountId: String(runtime.CLOUDFLARE_ACCOUNT_ID ?? ""),
    databaseId: STAGING_DATABASE_ID,
    token: String(runtime.CLOUDFLARE_API_TOKEN ?? ""),
  });
}

async function readPlan(db: D1Database) {
  const schema = await db.prepare(
    "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name",
  ).all<StagingResetSchemaRow>();
  const foreignKeysByChild: Record<string, StagingResetForeignKeyRow[]> = {};
  const tables = schema.results.filter((row) => row.type === "table" && !isSystemName(row.name));
  for (const table of tables) {
    const foreignKeys = await db.prepare(
      `PRAGMA foreign_key_list(${quoteStagingResetIdentifier(table.name)})`,
    ).all<StagingResetForeignKeyRow>();
    foreignKeysByChild[table.name] = foreignKeys.results;
  }
  return buildStagingSchemaResetPlan(schema.results, foreignKeysByChild);
}

async function assertCleanForeignKeys(db: D1Database): Promise<void> {
  const result = await db.prepare("PRAGMA foreign_key_check").all<Record<string, unknown>>();
  if (result.results.length !== 0) {
    throw new Error(`STAGING_RESET_FK_PRECHECK_FAILED:${result.results.length}`);
  }
}

export async function inspectStagingResetPlan(
  dependencies: { database?: D1Database; runtime?: NodeJS.ProcessEnv } = {},
): Promise<StagingResetPlan> {
  const db = dependencies.database ?? stagingDatabase(dependencies.runtime ?? process.env);
  await assertCleanForeignKeys(db);
  return (await readPlan(db)).plan;
}

export async function resetStagingSchema(
  dependencies: { database?: D1Database; runtime?: NodeJS.ProcessEnv; expectedPlanSha256?: string } = {},
): Promise<StagingResetPlan> {
  const db = dependencies.database ?? stagingDatabase(dependencies.runtime ?? process.env);
  await assertCleanForeignKeys(db);
  const { plan, statements } = await readPlan(db);
  const expected = dependencies.expectedPlanSha256 ?? process.env.EXPECTED_STAGING_RESET_PLAN_SHA256;
  if (!expected || expected !== plan.planSha256) {
    throw new Error("STAGING_RESET_PLAN_CHANGED_BEFORE_MUTATION");
  }

  for (let offset = 0; offset < statements.length; offset += BATCH_SIZE) {
    const chunk = statements.slice(offset, offset + BATCH_SIZE);
    await db.batch(chunk.map((statement) => db.prepare(statement)));
  }

  const remaining = await db.prepare(
    "SELECT type,name,tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name",
  ).all<StagingResetSchemaRow>();
  if (remaining.results.length > 0) {
    throw new Error("STAGING_RESET_SCHEMA_NOT_EMPTY:" +
      remaining.results.map((row) => `${row.type}:${row.name}`).join(","));
  }
  return plan;
}

async function main(): Promise<void> {
  const command = process.argv[2];
  try {
    const receipt = command === "plan"
      ? await inspectStagingResetPlan()
      : command === "reset"
        ? await resetStagingSchema()
        : null;
    if (!receipt) throw new Error("usage: staging-reset-reseed.ts plan|reset");
    process.stdout.write(JSON.stringify(receipt) + "\n");
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "STAGING_RESET_FAILED") + "\n");
    process.exitCode = 1;
  }
}

if (process.argv[1] && process.argv[1].endsWith("staging-reset-reseed.ts")) {
  await main();
}
