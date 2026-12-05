// PAP-1017: provider-observer integration, no live network or credentials.
import { env } from "cloudflare:test";
import { expect, it } from "vitest";
import { prepareGreenfieldInitialCenter } from "../ops/greenfield-initial-center-bootstrap-plan";
import { createPrivateCenterPhaseObserver, makePrivateCenterTransport } from "../ops/greenfield-private-center-observer";
import type { PrivateCenterWindow } from "../ops/greenfield-private-center-workflow";

const name = "pino-core-pap1017-private-center";
const account = "/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c";
const version = "11111111-2222-3333-4444-555555555555", deployment = "22222222-3333-4444-5555-666666666666";
const win: PrivateCenterWindow = {
  instanceId: "pap1017-fixture", migrationDigest: "e".repeat(64), migrations: ["0001_fixture.sql"],
  publicKey: { kty: "EC", crv: "P-256", x: "fixture", y: "fixture" },
  plan: { mode: "GREENFIELD_CLEAN_CUTOVER", sourceSha: "a".repeat(40), manifestHash: "b".repeat(64),
    authorizationHash: "c".repeat(64), issueNumber: 123, runId: "123456789", runAttempt: 1,
    candidateDb: "b7c0f18c-afc2-4f2c-beed-949838d9bbfd", oldDb: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
    oldVersion: "11111111-1111-1111-1111-111111111111", oldDeployment: "22222222-2222-2222-2222-222222222222",
    windowId: "33333333-3333-3333-3333-333333333333", isolationReceiptHash: "d".repeat(64) },
};
const clock = () => new Date("2026-12-05T00:00:30.000Z");
function fixture(options: { extraBinding?: boolean; ingress?: boolean; nonblank?: boolean; missingAuthority?: boolean;
  lateMain?: boolean; readbackDb?: D1Database; migrations?: string[]; wrongManifest?: boolean; badQuickCheck?: boolean } = {}) {
  const observedWindow = { ...win, migrations: options.migrations ?? win.migrations,
    plan: { ...win.plan, manifestHash: options.wrongManifest ? "f".repeat(64) : win.plan.manifestHash } };
  const p = observedWindow.plan;
  const privateBindings = [{ name: "DB", type: "d1", id: p.candidateDb },
    { name: "PINO_PRIVATE_CENTER_WINDOW", type: "plain_text", text: JSON.stringify(observedWindow) },
    { name: "CENTER_WORKFLOW", type: "workflow", workflow_name: name }];
  const oldBindings = [{ name: "DB", type: "d1", id: p.oldDb },
    { name: "MEDIA", type: "r2_bucket", bucket_name: "pino-media" },
    { name: "STAFF_DOCUMENTS", type: "r2_bucket", bucket_name: "pino-staff-documents-prod" },
    ...(options.extraBinding ? [{ name: "BAD", type: "d1", id: p.candidateDb }] : [])];
  let calls = 0, assertions = 0, mainReads = 0;
  const request: Parameters<typeof createPrivateCenterPhaseObserver>[0]["request"] = async a => {
    await Promise.resolve();
    calls++;
    const x = a.path.slice(account.length), privateScript = x.includes("/scripts/" + name + "/");
    const ok = (result: unknown) => ({ success: true, result });
    const row = (results: unknown[]) => ({ success: true, results, meta: { changes: 0, changed_db: false } });
    if (x === "/workers/scripts") return ok([{ id: "pino-core" }, { id: name }]);
    if (x.endsWith("/deployments")) return ok({ deployments: [{ id: privateScript ? deployment : p.oldDeployment,
      versions: [{ version_id: privateScript ? version : p.oldVersion, percentage: 100 }] }] });
    if (x.endsWith("/settings")) return ok({ bindings: privateScript ? privateBindings : oldBindings });
    if (x.includes("/versions/")) return ok({ id: privateScript ? version : p.oldVersion, resources: { bindings: privateScript ? privateBindings : oldBindings } });
    if (x.endsWith("/subdomain")) return ok({ enabled: options.ingress ?? false, previews_enabled: false });
    if (x.includes("/workers/domains") || x.endsWith("/objects?per_page=1")) return ok([]);
    if (x.endsWith("/domains/custom")) return ok({ domains: [] });
    if (x.endsWith("/domains/managed")) return ok({ enabled: false });
    if (x.endsWith("/query") && options.readbackDb) {
      const body = a.body as { sql: string };
      const statements = body.sql.split("; ").map(s => s.trim()).filter(Boolean);
      expect(statements.length).toBe(27);
      expect(statements.every(s => /^(SELECT |PRAGMA (quick_check|foreign_key_check)$)/.test(s))).toBe(true);
      const results = [];
      for (const statement of statements) {
        // Full quick_check belongs to the provider REST boundary (see
        // verifyCleanCandidateSchema). Workerd's local D1 binding is not that
        // boundary. Keep its response explicitly mocked; never skip the
        // production observer's required quick_check or its negative test.
        if (statement === "PRAGMA quick_check") {
          results.push(row([{ quick_check: options.badQuickCheck ? "failed" : "ok" }]));
          continue;
        }
        try {
          const r = await options.readbackDb.prepare(statement).all();
          expect(r.success).toBe(true);
          expect(r.meta.changes).toBe(0);
          expect(r.meta.changed_db).toBe(false);
          expect(r.meta.rows_written).toBe(0);
          results.push(row(r.results));
        } catch (error) {
          throw new Error("LOCAL_READBACK_QUERY_FAILED: " + statement, { cause: error });
        }
      }
      return ok(results);
    }
    if (x.endsWith("/query")) return ok([row([{ name: "0001_fixture.sql" }]), row([{ quick_check: options.badQuickCheck ? "failed" : "ok" }]), row([]),
      ...Array.from({ length: 21 }, (_, i) => row([{ n: options.nonblank && i === 5 ? 1 : 0 }])),
      row([]), row([]), row([])]);
    throw Error("Unexpected fixture request");
  };
  const observe = createPrivateCenterPhaseObserver({ window: observedWindow, workerVersion: version, workerDeployment: deployment,
    request, assertWindow: () => {
      assertions++;
      return options.missingAuthority ? Promise.reject(Error("WINDOW_AUTHORITY_MISSING")) : Promise.resolve();
    }, currentMain: () => Promise.resolve(++mainReads > 1 && options.lateMain ? "f".repeat(40) : p.sourceSha), clock });
  return { observe, calls: () => calls, assertions: () => assertions };
}
it("uses independent exact provider reads and rechecks window before and after", async () => {
  const f = fixture();
  expect(await f.observe("PREPARE")).toMatchObject({ currentMain: win.plan.sourceSha, boundDb: win.plan.candidateDb,
    candidateTraffic: 0, candidateServingBindings: 0, observedAt: clock().toISOString() });
  expect(f.calls()).toBeGreaterThan(15);
  expect(f.assertions()).toBe(2);
});
it("fails closed on absent authority, another candidate binding, public ingress, nonblank data or late source drift", async () => {
  const f = fixture({ missingAuthority: true });
  await expect(f.observe("PREPARE")).rejects.toThrow("WINDOW_AUTHORITY_MISSING");
  expect(f.calls()).toBe(0);
  for (const [options, error] of [
    [{ extraBinding: true }, "PRIVATE_CENTER_EXTERNAL_REFERENCE"],
    [{ ingress: true }, "PRIVATE_CENTER_PUBLIC_INGRESS"],
    [{ nonblank: true }, "PRIVATE_CENTER_D1_COUNT_DRIFT"],
    [{ lateMain: true }, "PRIVATE_CENTER_MAIN_DRIFT"],
  ] as const) await expect(fixture(options).observe("COMMIT")).rejects.toThrow(error);
  await expect(fixture({ badQuickCheck: true }).observe("PREPARE")).rejects.toThrow("PRIVATE_CENTER_D1_SCHEMA_DRIFT");
  await expect(fixture().observe("READBACK")).rejects.toThrow("PRIVATE_CENTER_D1_COUNT_DRIFT");
});
it("transport refuses arbitrary writes, SQL, account and instance routes without fetching", async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async () => { await Promise.resolve(); calls++; return Response.json({ success: true, result: [] }); };
  const request = makePrivateCenterTransport("fixture-token", win.instanceId, fakeFetch);
  await request({ method: "GET", path: account + "/workers/scripts" });
  for (const input of [
    { method: "POST", path: account + "/d1/database/" + win.plan.candidateDb + "/query", body: { sql: "DELETE FROM centers" } },
    { method: "GET", path: account + "/tokens" },
    { method: "GET", path: "https://example.com" },
    { method: "POST", path: account + "/workflows/" + name + "/instances/another/events/PAP1017_COMMIT", body: {} },
  ] as const) await expect(request(input)).rejects.toThrow("PRIVATE_CENTER_PATH_FORBIDDEN");
  expect(calls).toBe(1);
});

it("independently reads the actual canonical native D1 batch and rejects a changed manifest", async () => {
  const db = env.DB;
  const p = win.plan;
  const names = (await db.prepare("SELECT name FROM d1_migrations ORDER BY id").all<{ name: string }>()).results.map(r => r.name);
  expect(names.length).toBeGreaterThan(0);
  expect(await db.prepare("SELECT count(*) n FROM centers").first("n")).toBe(0);
  const observation = {
    currentMain: p.sourceSha, manifestHash: p.manifestHash, phase: "ISOLATED_CANDIDATE_BOOTSTRAP" as const,
    activeDb: p.oldDb, boundDb: p.candidateDb, activeVersion: p.oldVersion, activeDeployment: p.oldDeployment,
    traffic: 100, candidateTraffic: 0 as const, candidateServingBindings: 0 as const,
    isolationReceiptHash: p.isolationReceiptHash, observedAt: clock().toISOString(),
  };
  const prepared = await prepareGreenfieldInitialCenter(db, p, observation, clock());
  expect(prepared.status).toBe("PREPARED_BATCH_ONLY");
  expect((await db.batch(prepared.statements)).every(r => r.success)).toBe(true);
  // Diagnostic only: explicitly identify the local-binding quick_check limit.
  // Do not claim this is the provider integrity receipt.
  try {
    const q = await db.prepare("PRAGMA quick_check").all();
    console.info("LOCAL_QUICK_CHECK_DIAGNOSTIC", q.success ? "supported" : "failed");
  } catch (error) {
    console.info("LOCAL_QUICK_CHECK_DIAGNOSTIC", error instanceof Error && error.message.includes("SQLITE_NOMEM") ? "SQLITE_NOMEM" : "local_binding_error");
  }
  const options = { readbackDb: db, migrations: names };
  expect(await fixture(options).observe("READBACK")).toMatchObject({ manifestHash: p.manifestHash,
    boundDb: p.candidateDb, currentMain: p.sourceSha });
  await expect(fixture({ ...options, badQuickCheck: true }).observe("READBACK")).rejects.toThrow("PRIVATE_CENTER_D1_SCHEMA_DRIFT");
  await expect(fixture({ ...options, wrongManifest: true }).observe("READBACK")).rejects.toThrow("PRIVATE_CENTER_RECEIPT_DRIFT");
  await expect(fixture(options).observe("COMMIT")).rejects.toThrow("PRIVATE_CENTER_D1_COUNT_DRIFT");
}, 60_000);
