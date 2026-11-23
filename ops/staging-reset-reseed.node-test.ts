import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildStagingSchemaResetPlan,
  quoteStagingResetIdentifier,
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
  assert.deepEqual(plan.tableDropOrder, ["d1_migrations", "grandchild", "child", "parent"]);
  assert.match(statements[0]!, /^DROP VIEW/);
  assert.match(statements[1]!, /^DROP TRIGGER/);
  assert.equal(statements.at(-1), 'DROP TABLE IF EXISTS "parent"');
  assert.equal(plan.productionMutation, false);
  assert.equal(plan.tableCount, 4);
  assert.match(plan.planSha256, /^[0-9a-f]{64}$/);
});

void test("PAP-2273 reset rejects foreign-key cycles before making a plan", () => {
  const rows = [table("left"), table("right"), table("d1_migrations")];
  const keys = {
    left: [{ id: 0, seq: 0, table: "right", from: "right_id", to: "id", on_delete: "RESTRICT" }],
    right: [{ id: 0, seq: 0, table: "left", from: "left_id", to: "id", on_delete: "RESTRICT" }],
    d1_migrations: [],
  };
  assert.throws(() => buildStagingSchemaResetPlan(rows, keys), /STAGING_RESET_FOREIGN_KEY_CYCLE:left,right/);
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
