// PAP-1017: local migrated D1 only. No provider transport or credentials.
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import config from "../ops/wrangler.greenfield-clean-candidate.json";
import { executeCleanCandidateCenterSession, recoverCleanCandidateCenterSession } from "../ops/greenfield-clean-candidate-runtime";
import {
  GREENFIELD_CENTER_SCOPE, GREENFIELD_CENTER_AUDIT,
  type CleanCutoverCenterPlan, type CleanCutoverCenterObservation,
} from "../ops/greenfield-initial-center-bootstrap-plan";

const migrations = (env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS.map(m => m.name);
const now = new Date("2026-12-05T00:00:00.000Z");
const p: CleanCutoverCenterPlan = {
  mode: "GREENFIELD_CLEAN_CUTOVER", sourceSha: "a".repeat(40),
  manifestHash: "b".repeat(64), authorizationHash: "c".repeat(64),
  issueNumber: 123, runId: "123456789", runAttempt: 1,
  candidateDb: "b7c0f18c-afc2-4f2c-beed-949838d9bbfd",
  oldDb: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
  oldVersion: "11111111-1111-1111-1111-111111111111",
  oldDeployment: "22222222-2222-2222-2222-222222222222",
  windowId: "33333333-3333-3333-3333-333333333333",
  isolationReceiptHash: "d".repeat(64),
};
const o: CleanCutoverCenterObservation = {
  currentMain: p.sourceSha, manifestHash: p.manifestHash,
  phase: "ISOLATED_CANDIDATE_BOOTSTRAP", activeDb: p.oldDb,
  boundDb: p.candidateDb, activeVersion: p.oldVersion,
  activeDeployment: p.oldDeployment, traffic: 100,
  candidateTraffic: 0, candidateServingBindings: 0,
  isolationReceiptHash: p.isolationReceiptHash, observedAt: now.toISOString(),
};
const clock = () => now;
const observe = () => Promise.resolve(o);

it.sequential("denies wrong target, binding, migration and late observation drift without a Center write", async () => {
  let opens = 0, closes = 0, observations = 0;
  const open = () => {
    opens++;
    return Promise.resolve({ env: { DB: env.DB }, dispose: () => { closes++; return Promise.resolve(); } });
  };
  await expect(executeCleanCandidateCenterSession(config, migrations, { ...p, candidateDb: p.oldDb },
    open, observe, clock)).rejects.toThrow("CANDIDATE_SESSION_TARGET_DRIFT");
  await expect(executeCleanCandidateCenterSession({ ...config, workers_dev: true }, migrations, p,
    open, observe, clock)).rejects.toThrow("CANDIDATE_CONFIG_DRIFT");
  expect(opens).toBe(0);
  const extra = await executeCleanCandidateCenterSession(config, migrations, p, () => {
    opens++;
    return Promise.resolve({ env: { DB: env.DB, OTHER: env.DB }, dispose: () => { closes++; return Promise.resolve(); } });
  }, observe, clock);
  expect(extra).toMatchObject({ status: "HOLD_BEFORE_BATCH", sessionClosed: true, batchAttempted: false });
  const schema = await executeCleanCandidateCenterSession(config, migrations.slice(1), p, open, observe, clock);
  expect(schema).toMatchObject({ status: "HOLD_BEFORE_BATCH", sessionClosed: true, batchAttempted: false });
  const late = await executeCleanCandidateCenterSession(config, migrations, p, open,
    () => Promise.resolve(++observations === 1 ? o : { ...o, boundDb: p.oldDb }), clock);
  expect(late).toMatchObject({
    status: "HOLD_BEFORE_BATCH", sessionClosed: true, batchAttempted: false,
    batch: { phase: "prewrite-observation", reason: "CENTER_CLEAN_ISOLATION_DRIFT" },
  });
  const unavailable = await executeCleanCandidateCenterSession(config, migrations, p, open,
    () => Promise.reject(Error("provider request failed with private metadata")), clock);
  expect(unavailable).toMatchObject({
    status: "HOLD_BEFORE_BATCH", sessionClosed: true, batchAttempted: false,
    batch: { phase: "initial-observation", reason: "CENTER_OPERATION_FAILED" },
  });
  expect(opens).toBe(4);
  expect(closes).toBe(4);
  expect(await env.DB.prepare("SELECT count(*) n FROM centers").first("n")).toBe(0);
});

it.sequential("holds after restart when a lost response has no durable receipt and never resubmits the batch", async () => {
  let batches = 0, opens = 0, preparesOnRestart = 0;
  const db: Pick<D1Database, "prepare" | "batch"> = {
    prepare(sql: string) {
      if (opens > 1 && /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql)) preparesOnRestart++;
      return env.DB.prepare(sql);
    },
    batch: () => { batches++; return Promise.reject(Error("response lost")); },
  };
  const open = () => {
    opens++;
    return Promise.resolve({ env: { DB: db as D1Database }, dispose: () => Promise.resolve() });
  };
  const interrupted = await executeCleanCandidateCenterSession(config, migrations, p, open, observe, clock);
  expect(interrupted).toMatchObject({
    status: "HOLD_BATCH_OUTCOME_REQUIRES_READBACK", batchAttempted: true, outcomeUncertain: true,
  });
  const restarted = await recoverCleanCandidateCenterSession(config, migrations, p, open, observe, clock);
  expect(restarted).toMatchObject({
    status: "HOLD_BATCH_OUTCOME_REQUIRES_READBACK", batchAttempted: false, outcomeUncertain: true,
    sessionClosed: true, releaseAuthorized: false, reopenAuthorized: false,
  });
  expect(opens).toBe(2);
  expect(batches).toBe(1);
  expect(preparesOnRestart).toBe(0);
  expect(await env.DB.prepare("SELECT count(*) n FROM centers").first("n")).toBe(0);
});

it.sequential("executes the canonical batch on the same migrated binding, holds on failed disposal, and permits only exact receipt readback", async () => {
  let opens = 0, closes = 0, batches = 0;
  const db = {
    prepare: env.DB.prepare.bind(env.DB),
    batch: (statements: D1PreparedStatement[]) => { batches++; return env.DB.batch(statements); },
  } as D1Database;
  const open = (failClose: boolean) => () => {
    opens++;
    return Promise.resolve({ env: { DB: db }, dispose: () => {
      closes++;
      return failClose ? Promise.reject(Error("close unavailable")) : Promise.resolve();
    } });
  };
  const result = await executeCleanCandidateCenterSession(config, migrations, p, open(true), observe, clock);
  expect(result).toMatchObject({
    status: "HOLD_CANDIDATE_RUNTIME_DISPOSAL", sessionClosed: false, batchAttempted: true,
    batch: { status: "EXACT_CENTER_COMMIT_OBSERVED" }, releaseAuthorized: false,
    providerIdentityVerified: false, runtimeIsolationVerified: false,
  });
  expect(batches).toBe(1);
  // Fixture-only explicit recovery check, not an automatic reopen or retry.
  const replay = await recoverCleanCandidateCenterSession(config, migrations, p, open(false), observe, clock);
  expect(replay).toMatchObject({
    status: "EXACT_CENTER_ALREADY_COMMITTED", sessionClosed: true, batchAttempted: false,
    writeAuthorized: false, reopenAuthorized: false,
  });
  expect(batches).toBe(1);
  expect(opens).toBe(2);
  expect(closes).toBe(2);
  expect(await env.DB.prepare("SELECT count(*) n FROM centers").first("n")).toBe(1);
  expect(await env.DB.prepare("SELECT count(*) n FROM command_receipts WHERE command_scope=?").bind(GREENFIELD_CENTER_SCOPE).first("n")).toBe(1);
  expect(await env.DB.prepare("SELECT count(*) n FROM audit_events WHERE action=?").bind(GREENFIELD_CENTER_AUDIT).first("n")).toBe(1);
  const bad = await executeCleanCandidateCenterSession(config, migrations, { ...p, manifestHash: "f".repeat(64) },
    open(false), () => Promise.resolve({ ...o, manifestHash: "f".repeat(64) }), clock);
  expect(bad).toMatchObject({ status: "HOLD_BEFORE_BATCH", batchAttempted: false, sessionClosed: true });
  expect(batches).toBe(1);
});
