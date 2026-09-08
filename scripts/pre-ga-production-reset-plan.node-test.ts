import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCenterBootstrapQuery,
  buildSchemaWipeQuery,
  buildSchemaWipeStatements,
  isSystemSchemaName,
  quoteIdentifier,
  schemaRowsFromD1Payload,
  type SchemaRow,
} from "../ops/pre-ga-reset.ts";

function row(type: string, name: string, tblName = name): SchemaRow {
  return { type, name, tbl_name: tblName };
}

test("wipe plan quotes SQLite identifiers safely", () => {
  assert.equal(quoteIdentifier("plain"), '"plain"');
  assert.equal(quoteIdentifier('odd"name'), '"odd""name"');
});

test("wipe plan recognizes only reviewed system prefixes", () => {
  assert.equal(isSystemSchemaName("sqlite_sequence"), true);
  assert.equal(isSystemSchemaName("_cf_internal"), true);
  assert.equal(isSystemSchemaName("d1_migrations"), false);
});

test("wipe plan drops views before user tables and excludes system tables", () => {
  const rows = [
    row("table", "d1_migrations"),
    row("table", "parents"),
    row("table", "children"),
    row("view", "active_children"),
    row("index", "idx_children_parent", "children"),
    row("trigger", "children_guard", "children"),
    row("table", "sqlite_sequence"),
    row("table", "_cf_internal"),
  ];
  assert.deepEqual(buildSchemaWipeStatements(rows), [
    "PRAGMA defer_foreign_keys = on",
    'DROP VIEW IF EXISTS "active_children"',
    'DROP TABLE IF EXISTS "children"',
    'DROP TABLE IF EXISTS "d1_migrations"',
    'DROP TABLE IF EXISTS "parents"',
    "PRAGMA defer_foreign_keys = off",
  ]);
});

test("wipe plan fails closed without the migration ledger", () => {
  assert.throws(() => buildSchemaWipeStatements([row("table", "centers")]), /PRE_GA_RESET_MIGRATION_LEDGER_MISSING/);
});

test("wipe plan fails closed on unknown user schema object types", () => {
  assert.throws(
    () => buildSchemaWipeStatements([
      row("table", "d1_migrations"),
      row("virtual", "unexpected_object"),
    ]),
    /PRE_GA_RESET_UNSUPPORTED_SCHEMA_OBJECT:virtual:unexpected_object/,
  );
});


test("D1 REST schema payload is normalized into the wipe plan", () => {
  const rows = schemaRowsFromD1Payload({
    success: true,
    result: [{ success: true, results: [row("table", "d1_migrations"), row("table", "centers")] }],
  });
  const query = buildSchemaWipeQuery(rows);
  assert.match(query.sql, /DROP TABLE IF EXISTS \"centers\";/);
  assert.match(query.sql, /DROP TABLE IF EXISTS \"d1_migrations\";/);
  assert.equal((query as { params?: string[] }).params, undefined);
});

test("Center bootstrap query uses canonical candidate values and bound parameters", () => {
  const now = new Date("2026-09-08T08:00:00.000Z");
  const query = buildCenterBootstrapQuery(now);
  assert.match(query.sql, /ON CONFLICT\(center_key\) DO NOTHING/);
  assert.equal(query.params[1], "can-tho");
  assert.equal(query.params[2], "Cần Thơ");
  assert.equal(query.params[3], "Asia\/Ho_Chi_Minh");
  assert.equal(query.params[4], "active");
  assert.equal(query.params[5], now.toISOString());
  assert.equal(query.params[6], now.toISOString());
  assert.match(query.params[0] ?? "", /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
