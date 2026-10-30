import test from "node:test";
import assert from "node:assert/strict";
import { compareMigrationSnapshots } from "./staging-d1-migration-preflight.mjs";

const base = (database, applied, extra = {}) => ({
  database,
  observedAt: "2026-10-24T05:00:00Z",
  applied,
  foreignKeyViolationCount: 0,
  ...extra
});

test("reports 17 production migrations missing on staging and 3 source-only", () => {
  const shared = ["0115_a.sql", "0116_b.sql"];
  const productionExtras = Array.from({ length: 17 }, (_, n) =>
    String(117 + n).padStart(4, "0") + "_migration.sql"
  );
  const sourceExtras = ["0137_a.sql", "0138_b.sql", "0139_c.sql"];
  const report = compareMigrationSnapshots({
    sourceMigrations: [...shared, ...productionExtras, ...sourceExtras],
    staging: base("d1-staging", shared),
    production: base("d1-production", [...shared, ...productionExtras])
  });
  assert.equal(report.counts.missingOnStaging, 20);
  assert.equal(report.migrationDelta.productionAhead.length, 17);
  assert.deepEqual(report.migrationDelta.missingOnProduction, sourceExtras);
  assert.equal(report.verdict, "DRIFT_REQUIRES_RECONCILIATION");
  assert.equal(report.migrationAuthorized, false);
  assert.equal(report.productionMutation, false);
});

test("detects SQLite schema changes independently of migration ledger parity", () => {
  const source = ["0116_a.sql"];
  const report = compareMigrationSnapshots({
    sourceMigrations: source,
    staging: base("d1-staging", source, { schemaObjects: [{ type: "table", name: "students", sql: "CREATE TABLE students (id TEXT)" }] }),
    production: base("d1-production", source, { schemaObjects: [{ type: "table", name: "students", sql: "CREATE TABLE students (id TEXT, name TEXT)" }] })
  });
  assert.deepEqual(report.schemaDelta.definitionsDiffer, ["table:students"]);
  assert.equal(report.verdict, "DRIFT_REQUIRES_RECONCILIATION");
});

test("fails closed on missing provenance, unknown names, or duplicate ledger", () => {
  const source = ["0116_a.sql"];
  assert.throws(() => compareMigrationSnapshots({
    sourceMigrations: source,
    staging: { applied: source },
    production: base("d1-production", source)
  }), /provenance/);
  assert.throws(() => compareMigrationSnapshots({
    sourceMigrations: source,
    staging: base("d1-staging", [...source, ...source]),
    production: base("d1-production", source)
  }), /duplicate/);
  assert.throws(() => compareMigrationSnapshots({
    sourceMigrations: source,
    staging: base("same", source),
    production: base("same", source)
  }), /different/);
});

test("ledger parity remains advisory and never grants deployment/migration", () => {
  const source = ["0116_a.sql"];
  const report = compareMigrationSnapshots({
    sourceMigrations: source,
    staging: base("d1-staging", source),
    production: base("d1-production", source)
  });
  assert.equal(report.verdict, "LEDGER_PARITY_OBSERVED");
  assert.equal(report.foreignKeyCheck, "ZERO_ROWS");
  assert.equal(report.migrationAuthorized, false);
});
