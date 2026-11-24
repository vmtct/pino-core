import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildStagingSchemaResetPlan,
  inspectStagingResetPlan,
  quoteStagingResetIdentifier,
  resetStagingSchema,
} from "./staging-reset-reseed";

function table(name: string, sql = `CREATE TABLE ${name}(id TEXT PRIMARY KEY)`) {
  return { type: "table", name, tbl_name: name, sql };
}

void test("PAP-2273 reset drops children before parents and schema views first", () => {
  const rows = [
    table("parent"),
    table("child"),
    table("grandchild"),
    table("d1_migrations"),
    { type: "view", name: "identity_view", tbl_name: "identity_view", sql: "CREATE VIEW identity_view AS SELECT 1" },
    { type: "trigger", name: "write_guard", tbl_name: "parent", sql: "CREATE TRIGGER write_guard ..." },
    { type: "index", name: "child_idx", tbl_name: "child", sql: "CREATE INDEX child_idx ON child(id)" },
    table("sqlite_sequence"),
  ];
  const keys = {
    parent: [],
    child: [{ id: 0, seq: 0, table: "parent", from: "parent_id", to: "id", on_delete: "RESTRICT" }],
    grandchild: [{ id: 0, seq: 0, table: "child", from: "child_id", to: "id", on_delete: "RESTRICT" }],
    d1_migrations: [],
  };
  const { plan, statements } = buildStagingSchemaResetPlan(rows, keys);
  assert.equal(plan.contract, "PAP2273_STAGING_SCHEMA_RESET_PLAN_V2");
  assert.deepEqual(plan.tableDropOrder, ["d1_migrations", "grandchild", "child", "parent"]);
  assert.equal(statements[0], "PRAGMA defer_foreign_keys = ON");
  assert.match(statements[1]!, /^DROP VIEW/);
  assert.match(statements[2]!, /^DROP TRIGGER/);
  assert.equal(statements.at(-1), 'DROP TABLE IF EXISTS "parent"');
  assert.equal(plan.productionMutation, false);
  assert.equal(plan.tableCount, 4);
  assert.match(plan.planSha256, /^[0-9a-f]{64}$/);
});

void test("PAP-2273 reset deterministically orders foreign-key cycles", () => {
  const rows = [table("parent"), table("left"), table("right"), table("child"), table("d1_migrations")];
  const keys = {
    parent: [],
    left: [
      { id: 0, seq: 0, table: "right", from: "right_id", to: "id", on_delete: "RESTRICT" },
      { id: 1, seq: 0, table: "parent", from: "parent_id", to: "id", on_delete: "RESTRICT" },
    ],
    right: [{ id: 0, seq: 0, table: "left", from: "left_id", to: "id", on_delete: "RESTRICT" }],
    child: [{ id: 0, seq: 0, table: "left", from: "left_id", to: "id", on_delete: "RESTRICT" }],
    d1_migrations: [],
  };
  const { plan, statements } = buildStagingSchemaResetPlan(rows, keys);
  assert.deepEqual(plan.tableDropOrder, ["child", "d1_migrations", "left", "right", "parent"]);
  assert.equal(statements[0], "PRAGMA defer_foreign_keys = ON");
  assert.equal(statements.filter((statement) => statement.startsWith("DROP TABLE")).length, rows.length);
});

function memoryDatabase(
  schemaRows: Array<{ type: string; name: string; tbl_name: string; sql?: string }>,
  foreignKeysByChild: Record<string, Array<{
    id: number;
    seq: number;
    table: string;
    from: string;
    to: string | null;
    on_delete: string;
  }>>,
) {
  const batches: string[][] = [];
  const database = {
    prepare(sql: string) {
      return {
        sql,
        all: <T,>() => Promise.resolve().then(() => {
          if (sql === "PRAGMA foreign_key_check") return { results: [] as T[] };
          if (sql.startsWith("SELECT type,name,tbl_name,sql FROM sqlite_schema")) {
            return { results: schemaRows as T[] };
          }
          if (sql.startsWith("SELECT type,name,tbl_name FROM sqlite_schema")) {
            return { results: [] as T[] };
          }
          if (sql.startsWith("PRAGMA foreign_key_list(")) {
            const prefix = 'PRAGMA foreign_key_list("';
            const tableName = sql.slice(prefix.length, -2).replaceAll('""', '"');
            return { results: (foreignKeysByChild[tableName] ?? []) as T[] };
          }
          throw new Error(`UNEXPECTED_TEST_QUERY:${sql}`);
        }),
      };
    },
    batch(statements: Array<{ sql: string }>) {
      batches.push(statements.map((statement) => statement.sql));
      return Promise.resolve([]);
    },
  } as unknown as D1Database;
  return { database, batches };
}

void test("PAP-2273 · Core migration verification and M3 handoff packet resets cyclic schema in one D1 transaction", async () => {
  const rows = [table("left"), table("right"), table("d1_migrations")];
  const keys = {
    left: [{ id: 0, seq: 0, table: "right", from: "right_id", to: "id", on_delete: "RESTRICT" }],
    right: [{ id: 0, seq: 0, table: "left", from: "left_id", to: "id", on_delete: "RESTRICT" }],
    d1_migrations: [],
  };
  const { database, batches } = memoryDatabase(rows, keys);
  const plan = await inspectStagingResetPlan({ database });

  await assert.rejects(
    resetStagingSchema({ database, expectedPlanSha256: "0".repeat(64) }),
    /STAGING_RESET_PLAN_CHANGED_BEFORE_MUTATION/,
  );
  assert.equal(batches.length, 0);

  const reset = await resetStagingSchema({ database, expectedPlanSha256: plan.planSha256 });
  assert.equal(reset.planSha256, plan.planSha256);
  assert.equal(batches.length, 1);
  assert.equal(batches[0]?.[0], "PRAGMA defer_foreign_keys = ON");
  assert.equal(batches[0]?.length, plan.statementCount);
  assert.ok(plan.statementCount <= 2_000);
});

void test("PAP-2273 reset fails closed on unsupported schema and missing migration ledger", () => {
  assert.throws(
    () => buildStagingSchemaResetPlan([{ type: "virtual", name: "v", tbl_name: "v" }], {}),
    /STAGING_RESET_UNSUPPORTED_SCHEMA_OBJECT/,
  );
  assert.throws(
    () => buildStagingSchemaResetPlan([table("only_table")], { only_table: [] }),
    /STAGING_RESET_MIGRATION_LEDGER_MISSING/,
  );
  assert.throws(
    () => buildStagingSchemaResetPlan([table("d1_migrations")], {}),
    /STAGING_RESET_FOREIGN_KEYS_MISSING/,
  );
});

void test("PAP-2273 reset safely quotes schema identifiers", () => {
  assert.equal(quoteStagingResetIdentifier('odd"name'), '"odd""name"');
});

void test("PAP-2273 reset workflow is Founder-dispatched, serialized, Staging-only, and recovery-verified", () => {
  const workflow = readFileSync(new URL("../.github/workflows/staging-reset-reseed.yml", import.meta.url), "utf8");
  assert.match(workflow, /confirm_reset:[\s\S]*RESET_STAGING_ONLY/);
  assert.match(workflow, /github\.actor == 'vmtct'/);
  assert.match(workflow, /inputs\.confirm_reset == 'RESET_STAGING_ONLY'/);
  assert.match(workflow, /group: \$\{\{[^}]*pino-core-staging-d1-mutation/);
  assert.match(workflow, /group: pino-core-staging-worker-mutation/);
  assert.match(workflow, /a1eb92f1-66b8-4f03-a01b-73dfec1480f4/);
  assert.doesNotMatch(workflow, /--env production/);
  assert.match(workflow, /time_travel\/restore\?bookmark=/);
  assert.match(workflow, /::add-mask::\$bookmark/);
  const resetStep = workflow.split("- name: Reset Staging schema")[1]?.split("- name: Deploy exact Core Worker")[0] ?? "";
  assert.match(resetStep, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  const recovery = workflow.split("- name: Restore Staging D1")[1]?.split("- name: Upload reset")[0] ?? "";
  assert.ok(recovery.indexOf("time_travel/restore") < recovery.indexOf("wrangler rollback"));
  assert.match(recovery, /d1RestoredTo:\(if \$d1=="true"/);
  assert.match(recovery, /workerRestored:\(\$worker=="true"\)/);
  assert.match(workflow, /d1 migrations apply/);
  assert.match(workflow, /ops\/pre-ga-reset\.ts bootstrap-center staging/);
  assert.match(workflow, /core-staging-deployment-attestation\.mjs/);
  assert.match(workflow, /productionMutation:false/);
});
