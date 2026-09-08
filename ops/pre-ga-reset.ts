import fs from "node:fs";
import { createInitialCenterCandidate, matchesInitialCenterMeaning } from "../src/modules/center/application/bootstrap";

export interface SchemaRow { type: string; name: string; tbl_name: string }
interface D1QueryResult<T = unknown> { success?: boolean; results?: T[] }
interface D1Envelope<T = unknown> {
  success?: boolean;
  errors?: Array<{ message?: string }>;
  result?: Array<D1QueryResult<T>>;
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

function isSchemaRow(value: unknown): value is SchemaRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.type === "string" && typeof row.name === "string" && typeof row.tbl_name === "string";
}

export function schemaRowsFromD1Payload(payload: D1Envelope<unknown>): SchemaRow[] {
  if (payload.success !== true || !Array.isArray(payload.result) || payload.result.some((entry) => entry.success !== true)) {
    const detail = payload.errors?.map((error) => error.message).filter(Boolean).join(";") || "D1 query failed";
    throw new Error(`PRE_GA_RESET_D1_QUERY_FAILED:${detail}`);
  }
  const rows = payload.result.flatMap((entry) => entry.results ?? []);
  if (!rows.every(isSchemaRow)) throw new Error("PRE_GA_RESET_SCHEMA_PAYLOAD_INVALID");
  return rows;
}

export function buildSchemaWipeQuery(rows: SchemaRow[]): { sql: string } {
  const statements = buildSchemaWipeStatements(rows);
  return { sql: `${statements.join(";\n")};` };
}

export function buildCenterBootstrapQuery(now = new Date()): { sql: string; params: string[] } {
  const center = createInitialCenterCandidate(now);
  if (!matchesInitialCenterMeaning(center)) throw new Error("PRE_GA_RESET_CENTER_MEANING_DRIFT");
  return {
    sql: "INSERT INTO centers(id, center_key, display_name, time_zone, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(center_key) DO NOTHING",
    params: [center.id, center.key, center.displayName, center.timeZone, center.status, center.createdAt, center.updatedAt],
  };
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file:").href) {
  const command = process.argv[2];
  try {
    if (command === "plan-wipe") {
      const path = process.argv[3];
      if (!path) throw new Error("usage: pre-ga-reset.ts plan-wipe <d1-schema-json>");
      const payload = JSON.parse(fs.readFileSync(path, "utf8")) as D1Envelope<unknown>;
      console.log(JSON.stringify(buildSchemaWipeQuery(schemaRowsFromD1Payload(payload))));
    } else if (command === "plan-bootstrap-center") {
      console.log(JSON.stringify(buildCenterBootstrapQuery()));
    } else {
      throw new Error("usage: pre-ga-reset.ts plan-wipe <d1-schema-json>|plan-bootstrap-center");
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "PRE_GA_RESET_FAILED");
    process.exitCode = 1;
  }
}
