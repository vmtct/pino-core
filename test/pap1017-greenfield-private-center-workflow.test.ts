// PAP-1017: local D1 and simulated durable step driver. No provider calls.
import { applyD1Migrations, env } from "cloudflare:test";
import { expect, it } from "vitest";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import {
  runPrivateCenterWindow, type PrivateCenterWindow, type CenterPhaseDriver,
} from "../ops/greenfield-private-center-workflow";
import { encodePrivateCenterGrant } from "../ops/greenfield-private-center-grant";
import {
  GREENFIELD_CENTER_SCOPE, GREENFIELD_CENTER_AUDIT,
  type CleanCutoverCenterObservation, type CleanCutoverCenterPlan,
} from "../ops/greenfield-initial-center-bootstrap-plan";

import baseConfig from "../ops/wrangler.greenfield-private-center.json";
import { preparePrivateCenterDeployment } from "../ops/greenfield-private-center-deployment";

const plan: CleanCutoverCenterPlan = {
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
const instance = { instanceId: "pap1017-test-window", workflowName: "pino-core-pap1017-private-center", payload: { windowId: plan.windowId } };
const testEnv = env as Cloudflare.Env & { TEST_MIGRATIONS: D1Migration[]; MIGRATION_REHEARSAL_DB: D1Database };
const migrations = testEnv.TEST_MIGRATIONS.map(m => m.name);
async function fixture(options: { badPhase?: string; retryCommit?: boolean; loseResponse?: boolean; oldReadback?: boolean } = {}, fixtureDb = env.DB) {
  const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pin: PrivateCenterWindow = {
    instanceId: instance.instanceId, plan, migrations, migrationDigest: "e".repeat(64),
    publicKey: await crypto.subtle.exportKey("jwk", key.publicKey),
  };
  let time = Date.parse("2026-12-05T00:00:00.000Z");
  let writes = 0;
  const phases: string[] = [];
  const db = {
    prepare: fixtureDb.prepare.bind(fixtureDb),
    batch: async (stmts: D1PreparedStatement[]) => {
      writes++;
      const result = await fixtureDb.batch(stmts);
      if (options.loseResponse) throw Error("synthetic transport failure after commit");
      return result;
    },
  } as D1Database;
  const driver: CenterPhaseDriver = {
    wait: async phase => {
      phases.push(phase);
      time += 1_000;
      const observedAt = new Date(options.oldReadback && phase === "READBACK" ? time - 2_000 : time).toISOString();
      const o: CleanCutoverCenterObservation = {
        currentMain: plan.sourceSha, manifestHash: plan.manifestHash, phase: "ISOLATED_CANDIDATE_BOOTSTRAP",
        activeDb: plan.oldDb, boundDb: options.badPhase === phase ? plan.oldDb : plan.candidateDb,
        activeVersion: plan.oldVersion, activeDeployment: plan.oldDeployment,
        traffic: 100, candidateTraffic: 0, candidateServingBindings: 0,
        isolationReceiptHash: plan.isolationReceiptHash, observedAt,
      };
      const payload = encodePrivateCenterGrant({ phase, instanceId: pin.instanceId,
        migrationDigest: pin.migrationDigest, plan }, o, new Date(time + 30_000).toISOString());
      const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
        key.privateKey, new TextEncoder().encode(payload)));
      return { payload, signature: btoa(String.fromCharCode(...signature))
        .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") };
    },
    step: (name, callback) => callback(options.retryCommit && name === "commit-center-once" ? 2 : 1, 1, 0),
  };
  const run = (trigger = instance) => runPrivateCenterWindow(db, JSON.stringify(pin), trigger, driver, () => new Date(time));
  return { run, writes: () => writes, phases };
}

it("denies wrong instance, unsigned target drift and reexecuted commit before any batch", async () => {
  const wrong = await fixture();
  expect(await wrong.run({ ...instance, instanceId: "wrong" })).toMatchObject({ status: "HOLD_BEFORE_BATCH", phase: "ADMISSION" });
  expect(wrong.phases).toEqual([]);
  const drift = await fixture({ badPhase: "PREPARE" });
  expect(await drift.run()).toMatchObject({ status: "HOLD_BEFORE_BATCH", phase: "PREPARE" });
  const retry = await fixture({ retryCommit: true });
  expect(await retry.run()).toMatchObject({ status: "HOLD_REQUIRES_INDEPENDENT_READBACK", phase: "COMMIT" });
  expect(retry.phases).toEqual(["PREPARE", "COMMIT"]);
  expect(wrong.writes() + drift.writes() + retry.writes()).toBe(0);
  expect(await env.DB.prepare("SELECT count(*) n FROM centers").first("n")).toBe(0);
});

it("commits once, verifies independent signed readback and refuses later duplicate execution", async () => {
  const f = await fixture({ loseResponse: true });
  expect(await f.run()).toMatchObject({ status: "EXACT_CENTER_COMMIT_OBSERVED",
    phase: "READBACK", batchAttempted: true, outcomeUncertain: true, releaseAuthorized: false,
    closureVerified: false, providerIdentityVerified: false });
  expect(f.phases).toEqual(["PREPARE", "COMMIT", "READBACK"]);
  expect(f.writes()).toBe(1);
  expect(await f.run()).toMatchObject({ status: "HOLD_BEFORE_BATCH", phase: "PREPARE" });
  expect(f.writes()).toBe(1);
  expect(await env.DB.prepare("SELECT count(*) n FROM centers").first("n")).toBe(1);
  expect(await env.DB.prepare("SELECT count(*) n FROM command_receipts WHERE command_scope=?").bind(GREENFIELD_CENTER_SCOPE).first("n")).toBe(1);
  expect(await env.DB.prepare("SELECT count(*) n FROM audit_events WHERE action=?").bind(GREENFIELD_CENTER_AUDIT).first("n")).toBe(1);
});

it("holds committed state if independent readback observation predates batch", async () => {
  // Vitest shares storage between tests in this file. Rehearse the
  // independent post-commit failure against a second migrated local D1.
  const isolated = testEnv.MIGRATION_REHEARSAL_DB;
  await applyD1Migrations(isolated, testEnv.TEST_MIGRATIONS);
  expect(await isolated.prepare("SELECT count(*) n FROM centers").first("n")).toBe(0);
  const f = await fixture({ oldReadback: true }, isolated);
  expect(await f.run()).toMatchObject({ status: "HOLD_REQUIRES_INDEPENDENT_READBACK", phase: "READBACK", batchAttempted: true });
  expect(f.writes()).toBe(1);
  expect(await isolated.prepare("SELECT count(*) n FROM centers").first("n")).toBe(1);
}, 180_000);

it("packages one private Center deployment window without carrying arbitrary input into the binding", async () => {
  const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pin: PrivateCenterWindow = {
    instanceId: instance.instanceId, plan, migrations, migrationDigest: "e".repeat(64),
    publicKey: await crypto.subtle.exportKey("jwk", key.publicKey),
  };
  const config = preparePrivateCenterDeployment(baseConfig, JSON.stringify({
    ...pin, unexpected: "excluded", plan: { ...plan, unexpected: "excluded" },
  }));
  const { define, ...deployment } = config;
  expect(deployment).toEqual(baseConfig);
  expect(Object.keys(define)).toEqual(["PINO_PRIVATE_CENTER_WINDOW"]);
  const windowPayload = JSON.parse(define.PINO_PRIVATE_CENTER_WINDOW) as string;
  expect(new TextEncoder().encode(windowPayload).byteLength).toBeGreaterThan(5 * 1024);
  expect(JSON.parse(windowPayload)).toEqual({
    ...pin,
    publicKey: { kty: "EC", crv: "P-256", x: pin.publicKey.x, y: pin.publicKey.y },
  });
  expect(() => preparePrivateCenterDeployment({ ...baseConfig, workers_dev: true }, JSON.stringify(pin)))
    .toThrow("PRIVATE_CENTER_CONFIG_DRIFT");
  expect(() => preparePrivateCenterDeployment({ ...baseConfig, kv_namespaces: [{ binding: "KV" }] }, JSON.stringify(pin)))
    .toThrow("PRIVATE_CENTER_CONFIG_DRIFT");
  expect(() => preparePrivateCenterDeployment(baseConfig,
    JSON.stringify({ ...pin, plan: { ...plan, candidateDb: plan.oldDb } })))
    .toThrow("PRIVATE_CENTER_CONFIG_TARGET_DRIFT");
  expect(() => preparePrivateCenterDeployment(baseConfig,
    JSON.stringify({ ...pin, publicKey: { ...pin.publicKey, d: "private" } })))
    .toThrow("PRIVATE_CENTER_WINDOW_DRIFT");
});
