import assert from "node:assert/strict";
import test from "node:test";
import {
  COMPARATOR_CENTER, COMPARATOR_CONFIRM, assertPap1349Execution,
  provisionPap1349ComparatorCenter, type ComparatorExecution,
} from "./pap1349-comparator-center-staging";

const sha = "a".repeat(40);
const exec: ComparatorExecution = { coreSha: sha, workflowRunId: "41500012345", issueKey: "PAP-1349" };
const valid = {
  GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "vmtct/pino-core", GITHUB_ACTOR: "vmtct",
  GITHUB_REF: "refs/heads/main", GITHUB_SHA: sha, CORE_SHA: sha,
  PINO_APP_ENV: "staging", PAP1349_ISSUE: "PAP-1349", PAP1349_CONFIRM: COMPARATOR_CONFIRM,
  CLOUDFLARE_ACCOUNT_ID: "952c3c8a236f8e4cbcf6ee10b86ad70c",
  PAP1349_STAGING_D1_ID: "a1eb92f1-66b8-4f03-a01b-73dfec1480f4",
  GITHUB_RUN_ID: "41500012345", CLOUDFLARE_API_TOKEN: "synthetic-test-token",
};

type Stmt = { sql: string; args: unknown[]; bind(...values: unknown[]): Stmt; first(): Promise<unknown> };
class MemoryDb {
  center: Record<string,unknown> | null = null;
  audited = 0;
  receipted = 0;
  failBatch = false;
  simulateCenterRaceOnFailure = false;
  prepare(sql: string): Stmt {
    const statement: Stmt = {
      sql, args: [],
      bind(...values) { this.args = values; return this; },
      first: () => Promise.resolve(sql.includes("FROM centers WHERE center_key") ? this.center : null),
    };
    return statement;
  }
  batch(statements: Stmt[]) {
    if (this.failBatch) {
      if (this.simulateCenterRaceOnFailure) {
        this.center = { id:"019a01a1-1111-7000-8000-111111111111",center_key:COMPARATOR_CENTER.key,
          display_name:COMPARATOR_CENTER.displayName,time_zone:COMPARATOR_CENTER.timeZone,
          status:COMPARATOR_CENTER.status,created_at:"",updated_at:"" };
      }
      throw new Error("DATABASE_NOT_WRITABLE");
    }
    const center = statements.find(s => s.sql.includes("INSERT INTO centers("));
    const receipt = statements.find(s => s.sql.includes("INSERT INTO command_receipts("));
    const audit = statements.find(s => s.sql.includes("INSERT INTO audit_events ("));
    if (!center || !receipt || !audit || statements.length !== 3) throw new Error("INCOMPLETE_ATOMIC_BATCH");
    this.center = {
      id:center.args[0], center_key:center.args[1], display_name:center.args[2],
      time_zone:center.args[3],status:center.args[4],created_at:center.args[5],updated_at:center.args[6],
    };
    this.receipted++;
    this.audited++;
    return Promise.resolve([{meta:{changes:1}}]);
  }
}
const db = (value: MemoryDb) => value as unknown as D1Database;

void test("only exact Founder workflow / repo / main / staging / fixed D1 / token is admissible", () => {
  assert.deepEqual(assertPap1349Execution(valid), exec);
  for (const [name, bad] of [
    ["GITHUB_ACTOR","other"],["GITHUB_REPOSITORY","another/repo"],["GITHUB_REF","refs/heads/dev"],
    ["PINO_APP_ENV","production"],["PAP1349_ISSUE","PAP-999"],["PAP1349_CONFIRM","no"],
    ["PAP1349_STAGING_D1_ID","production"],["GITHUB_SHA","b".repeat(40)],["GITHUB_RUN_ID","0"],
    ["CLOUDFLARE_API_TOKEN",""],
  ] as const) {
    assert.throws(() => assertPap1349Execution({...valid,[name]:bad}), /PAP1349_/);
  }
});
void test("first authorized invocation atomically creates exactly one synthetic Center, receipt and audit", async () => {
  const store = new MemoryDb();
  const result = await provisionPap1349ComparatorCenter(db(store), exec, new Date("2026-11-02T08:00:00Z"));
  assert.equal(result.transition, "CREATED");
  assert.equal(result.centerKey, "e2e-comparator");
  assert.equal(store.audited, 1);
  assert.equal(store.receipted, 1);
  assert.equal(store.center?.center_key, COMPARATOR_CENTER.key);
  assert.equal(store.center?.display_name, COMPARATOR_CENTER.displayName);
  assert.equal(store.center?.time_zone, "Asia/Ho_Chi_Minh");
  const again = await provisionPap1349ComparatorCenter(db(store), exec);
  assert.equal(again.transition, "EXISTING");
  assert.equal(again.centerId, result.centerId);
  assert.equal(store.audited, 1);
  assert.equal(store.receipted, 1);
});
void test("existing inactive / renamed / different-timezone Center fails closed", async () => {
  for (const difference of [
    { status:"inactive" }, { display_name:"Live Center" }, { time_zone:"UTC" },
  ]) {
    const store = new MemoryDb();
    store.center = {id:"019a01a1-1111-7000-8000-111111111111",center_key:"e2e-comparator",
      display_name:"[E2E] Comparator",time_zone:"Asia/Ho_Chi_Minh",status:"active",created_at:"",updated_at:"",...difference};
    await assert.rejects(() => provisionPap1349ComparatorCenter(db(store),exec), /PAP1349_CENTER_MEANING_CONFLICT/);
    assert.equal(store.audited,0);
  }
});
void test("database failure cannot claim created Center or audit", async () => {
  const store = new MemoryDb();store.failBatch = true;
  await assert.rejects(() => provisionPap1349ComparatorCenter(db(store),exec), /DATABASE_NOT_WRITABLE/);
  assert.equal(store.center,null);assert.equal(store.audited,0);assert.equal(store.receipted,0);
});
void test("concurrent canonical Center cannot turn a failed atomic batch into fake REPLAYED success", async () => {
  const store = new MemoryDb();
  store.failBatch = true;
  store.simulateCenterRaceOnFailure = true;
  await assert.rejects(() => provisionPap1349ComparatorCenter(db(store), exec), /DATABASE_NOT_WRITABLE/);
  assert.equal(store.center?.center_key, COMPARATOR_CENTER.key);
  assert.equal(store.receipted, 0);
  assert.equal(store.audited, 0);
});
void test("invalid source SHA, issue or timestamp cannot reach database", async () => {
  const store = new MemoryDb();
  await assert.rejects(() => provisionPap1349ComparatorCenter(db(store), {...exec,coreSha:"invalid"}), /UNAUTHORIZED/);
  await assert.rejects(() => provisionPap1349ComparatorCenter(db(store), exec, new Date("invalid")), /INVALID_CLOCK/);
  assert.equal(store.center,null);
});
