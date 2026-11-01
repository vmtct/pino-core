import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { CenterService } from "../src/modules/center/application/center-service";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { OperatingCycleService } from "../src/modules/operating-cycle/application/operating-cycle-service";
import type { Term } from "../src/modules/operating-cycle/domain/operating-cycle";
import { D1OperatingCycleRepository } from "../src/modules/operating-cycle/infrastructure/d1/operating-cycle-repository";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeWorkforcePlanningAsPrincipal, executeWorkforcePlanningPasswordRequest } from "../src/transport/workforce/workforce-planning-transport";

const db = env.DB;
const repo = new D1OperatingCycleRepository(db);
const centers = new CenterService(new D1CenterRepository(db));
const cycles = new OperatingCycleService(repo, centers);
let founder: AccessPrincipal, manager: AccessPrincipal, globalManager: AccessPrincipal;
let centerId: Term["centerId"];
let sequence = 0;
const base = { code: "PAP1318", displayName: "Global Term", startDate: "2026-11-01", endDate: "2026-11-30" };
function call(method: string, path: string, body?: unknown, key = `pap1318-${++sequence}`, actor = founder) {
  return executeWorkforcePlanningAsPrincipal(env, { method, path, body, idempotencyKey: key }, actor);
}
async function create(code = `PAP1318-${++sequence}`) {
  const response = await call("POST", "global-terms/ho", { ...base, code });
  expect(response.status).toBe(201);
  return (response.body as { data: Term }).data;
}
function mutation(term: Term, operation: string, body: object, key?: string) {
  return call("POST", `global-terms/ho/${term.id}/${operation}`, { expectedUpdatedAt: term.updatedAt, ...body }, key);
}
async function counts(id: string) {
  return {
    audits: (await db.prepare("SELECT COUNT(*) n FROM audit_events WHERE subject_id=?").bind(id).first<{ n: number }>())!.n,
    receipts: (await db.prepare("SELECT COUNT(*) n FROM command_receipts WHERE subject_id=?").bind(id).first<{ n: number }>())!.n,
  };
}

describe("PAP-1318 secure Global Term CRUD (PAP-1317)", () => {
  beforeAll(async () => {
    const context = createRequestContext("development");
    const bootstrap = await ensureFounderBootstrap(db, context, "pap1318-founder@pino.invalid");
    await ensurePermissionRegistry(db, context);
    founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${bootstrap.founderUserId}`, email: bootstrap.normalizedEmail };
    centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
    const access = new AccessService(db);
    for (const scope of ["CENTER", "GLOBAL"] as const) {
      const userId = createCanonicalId<"access_user">();
      const at = new Date().toISOString();
      await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)").bind(userId, at, at).run();
      const roleId = await access.createRole(context, founder, {
        roleKey: `pap1318-${scope.toLowerCase()}`, displayName: "Manager",
        permissionKeys: ["team.bo.access", "operating_cycle.global_week.manage"],
      });
      await access.assignRole(context, founder, { userId, roleId, scopeType: scope, scopeId: scope === "CENTER" ? centerId : null });
      const actor: AccessPrincipal = { userId, staffMemberId: null, externalProvider: "local_password", externalSubject: `local-password:${userId}`, email: "pap1318-manager@pino.invalid" };
      if (scope === "CENTER") manager = actor; else globalManager = actor;
    }
  });

  it("denies anonymous, non-Founder and Manager even with GLOBAL permission on every operation", async () => {
    const term = await create();
    const requests = [
      ["GET", "global-terms/ho"], ["GET", `global-terms/ho/${term.id}`],
      ["POST", "global-terms/ho"], ["POST", `global-terms/ho/${term.id}/update`],
      ["POST", `global-terms/ho/${term.id}/delete`],
    ];
    for (const [method, path] of requests) {
      for (const actor of [manager, globalManager]) expect((await call(method!, path!, {}, undefined, actor)).status).toBe(403);
      expect((await executeWorkforcePlanningPasswordRequest({ ...env, STAFF_PASSWORD_PEPPER: "pap1318-local-test-pepper-at-least-32-chars" }, { method: method!, path: path! }, "invalid")).status).toBe(401);
    }
    expect((await SELF.fetch("https://core.pino.invalid/api/bo/global-terms/ho")).status).not.toBe(200);
  });

  it("creates with a canonical server anchor, validates input, lists counts and reads canonical history", async () => {
    const key = "pap1318-create-replay";
    const first = await call("POST", "global-terms/ho", base, key);
    expect(first.status).toBe(201);
    const term = (first.body as { data: Term }).data;
    expect(term).toMatchObject({ scopeType: "GLOBAL", centerId });
    expect((await call("POST", "global-terms/ho", base, key)).body).toEqual(first.body);
    expect((await call("POST", "global-terms/ho", { ...base, displayName: "different" }, key)).status).toBe(409);
    expect((await call("POST", "global-terms/ho", base)).status).toBe(409);
    for (const extra of [{ centerId }, { scopeType: "CENTER" }, { id: term.id }]) {
      expect((await call("POST", "global-terms/ho", { ...base, ...extra })).status).toBe(400);
    }
    for (const invalid of [{ startDate: "2026-02-30" }, { endDate: "2026-10-01" }, { code: " " }, { displayName: "x".repeat(161) }]) {
      expect((await call("POST", "global-terms/ho", { ...base, ...invalid })).status).toBe(400);
    }
    const detail = await call("GET", `global-terms/ho/${term.id}`);
    expect(detail.body).toMatchObject({ data: { ...term, weeks: [], history: [expect.objectContaining({ actorId: founder.userId, action: "OPERATING_CYCLE_TERM_CREATED" })] } });
    const list = await call("GET", "global-terms/ho");
    expect((list.body as { data: unknown[] }).data).toContainEqual({ ...term, weekCount: 0 });
    expect(await counts(term.id)).toEqual({ audits: 1, receipts: 1 });
    expect((await call("GET", "global-terms/ho", { centerId })).status).toBe(400);
  });

  it("updates all structural fields only without dependents, replays snapshots, and rejects stale versions", async () => {
    const term = await create();
    const body = { displayName: "Corrected", code: "PAP1318-CORRECTED", startDate: "2026-12-01", endDate: "2026-12-31" };
    const first = await mutation(term, "update", body, "pap1318-update");
    expect(first.status).toBe(200);
    const updated = (first.body as { data: Term }).data;
    expect(updated).toMatchObject({ ...body, id: term.id, scopeType: "GLOBAL", centerId: term.centerId });
    expect(updated.updatedAt > term.updatedAt).toBe(true);
    expect((await mutation(term, "update", body, "pap1318-update")).body).toEqual(first.body);
    expect((await mutation(term, "update", { displayName: "Stale" })).status).toBe(409);
    expect((await mutation(term, "delete", {})).status).toBe(409);
    expect((await mutation(updated, "update", { displayName: "Mismatch" }, "pap1318-update")).status).toBe(409);
    expect(await counts(term.id)).toEqual({ audits: 2, receipts: 2 });
    expect((await mutation(updated, "delete", {}, "pap1318-delete")).status).toBe(200);
    expect((await mutation(updated, "delete", {}, "pap1318-delete")).status).toBe(200);
    expect((await mutation(term, "update", body, "pap1318-update")).body).toEqual(first.body);
    expect(await counts(term.id)).toEqual({ audits: 3, receipts: 3 });
    expect((await call("GET", `global-terms/ho/${term.id}`)).status).toBe(404);
  });

  it("preserves W1-W4 and denies referenced delete and code/date edits while permitting displayName", async () => {
    const term = await create();
    for (let ordinal = 1; ordinal <= 4; ordinal++) {
      const day = String(ordinal).padStart(2, "0");
      await cycles.createTermWeek({ termId: term.id, code: `W${ordinal}`, ordinal, startDate: `2026-11-${day}`, endDate: `2026-11-${day}`, rhythmKey: "BUILD" });
    }
    const before = await cycles.listTermWeeks(term.id);
    for (const change of [{ code: "new-code" }, { startDate: "2026-10-01" }, { endDate: "2026-12-31" }]) {
      expect((await mutation(term, "update", { displayName: "Changed", ...change })).status).toBe(409);
    }
    expect((await mutation(term, "delete", {})).status).toBe(409);
    expect(await counts(term.id)).toEqual({ audits: 1, receipts: 1 });
    expect((await mutation(term, "update", { displayName: "Renamed" })).status).toBe(200);
    expect(await cycles.listTermWeeks(term.id)).toEqual(before);
    await expect(db.prepare("DELETE FROM terms WHERE id=?").bind(term.id).run()).rejects.toThrow(/FOREIGN KEY/);
  });

  it("rejects CENTER terms, unknown identity, unsupported verbs and aliases", async () => {
    const local = await cycles.createTerm({ ...base, code: "PAP1318-LOCAL", centerId });
    for (const id of [local.id, createCanonicalId<"term">()]) {
      expect((await call("GET", `global-terms/ho/${id}`)).status).toBe(404);
      expect((await mutation({ ...local, id }, "update", { displayName: "Wrong" })).status).toBe(404);
      expect((await mutation({ ...local, id }, "delete", {})).status).toBe(404);
    }
    for (const path of ["global-terms", "global-terms/bo", "global-terms/ho/extra/path"]) expect((await call("GET", path)).status).toBe(404);
    expect((await call("DELETE", `global-terms/ho/${local.id}`)).status).toBe(404);
  });

  it("commits exactly one winner for concurrent CAS updates and deterministic duplicate deletion", async () => {
    const term = await create();
    const results = await Promise.all([mutation(term, "update", { displayName: "One" }), mutation(term, "update", { displayName: "Two" })]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    const current = await cycles.getGlobalTerm(term.id);
    const deletes = await Promise.all([mutation(current, "delete", {}, "pap1318-race-delete"), mutation(current, "delete", {}, "pap1318-race-delete")]);
    expect(deletes.map(r => r.status)).toEqual([200, 200]);
    expect(deletes[0]!.body).toEqual(deletes[1]!.body);
    expect(await counts(term.id)).toEqual({ audits: 3, receipts: 3 });
  });

  it("rolls back state when the audit append fails and allows the same command to retry", async () => {
    const term = await create();
    await db.prepare(`CREATE TRIGGER pap1318_fail_audit BEFORE INSERT ON audit_events
      WHEN NEW.action='OPERATING_CYCLE_GLOBAL_TERM_UPDATED'
      BEGIN SELECT RAISE(ABORT,'PAP1318_INJECTED_AUDIT_FAILURE'); END`).run();
    try {
      expect((await mutation(term, "update", { displayName: "Rollback" }, "pap1318-rollback")).status).toBe(503);
      expect(await cycles.getGlobalTerm(term.id)).toEqual(term);
      expect(await counts(term.id)).toEqual({ audits: 1, receipts: 1 });
    } finally { await db.exec("DROP TRIGGER pap1318_fail_audit"); }
    expect((await mutation(term, "update", { displayName: "Rollback" }, "pap1318-rollback")).status).toBe(200);
  });

  it("keeps create replay deterministic after update and deletion", async () => {
    const key = "pap1318-create-lifecycle";
    const body = { ...base, code: "PAP1318-CREATE-LIFECYCLE" };
    const original = await call("POST", "global-terms/ho", body, key);
    const term = (original.body as { data: Term }).data;
    const renamed = await mutation(term, "update", { displayName: "Later" });
    expect((await call("POST", "global-terms/ho", body, key)).body).toEqual(original.body);
    expect((await mutation((renamed.body as { data: Term }).data, "delete", {})).status).toBe(200);
    expect((await call("POST", "global-terms/ho", body, key)).body).toEqual(original.body);
    expect(await repo.findTermById(term.id)).toBeNull();
  });

  it("keeps the schema reference inventory restrictive and rejects a new direct FK reference", async () => {
    const definitions = await db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all<{ name: string; sql: string }>();
    const fkToTerms = definitions.results.filter(row => /REFERENCES\s+["'`]?\s*terms\s*\(\s*id\s*\)\s+ON\s+DELETE\s+RESTRICT/i.test(row.sql));
    expect(fkToTerms.some(row => row.name === "term_weeks")).toBe(true);
    const term = await create();
    await db.exec("CREATE TABLE pap1318_reference(term_id TEXT REFERENCES terms(id) ON DELETE RESTRICT)");
    try {
      await db.prepare("INSERT INTO pap1318_reference VALUES(?)").bind(term.id).run();
      expect((await mutation(term, "delete", {})).status).toBe(409);
      expect(await repo.findTermById(term.id)).toEqual(term);
      expect(await counts(term.id)).toEqual({ audits: 1, receipts: 1 });
    } finally { await db.exec("DROP TABLE pap1318_reference"); }
  });

  it("fails closed when there is no active canonical Center", async () => {
    await db.prepare("UPDATE centers SET status='inactive'").run();
    try { expect((await call("POST", "global-terms/ho", { ...base, code: "PAP1318-NO-ANCHOR" })).status).toBe(409); }
    finally { await db.prepare("UPDATE centers SET status='active' WHERE id=?").bind(centerId).run(); }
  });
});
