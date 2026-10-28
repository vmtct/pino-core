import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { StaffPasswordService } from "../src/modules/access-control/application/staff-password-service";
import type { AccessPrincipal, EffectiveGrant } from "../src/modules/access-control/domain/types";
import { AccessRepository } from "../src/modules/access-control/infrastructure/d1/access-repository";
import { PublicBoViewsService, type PublicViewRecord } from "../src/modules/bo-shared-views/application/public-view-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessPasswordSession } from "../src/transport/bo/bo-transport";
import { teamBoSharedViews } from "../src/transport/http/routes/team-bo-shared-views";

const db = env.DB;
const actor = parseCanonicalId<"access_user">("0199dc10-0000-7000-8000-000000000001");
const secondActor = parseCanonicalId<"access_user">("0199dc10-0000-7000-8000-000000000002");
const base = {
  search: "", sort: null, filters: [], logic: "and", groupBy: null, hideEmptyGroups: true,
  columns: { order: ["name", "status", "center"], visible: ["name", "status", "center"] },
};
const frozen = (boundary: string | null) => ({ ...base, columns: { ...base.columns, frozenThrough: boundary } });
const service = new PublicBoViewsService(db);
const testEnv = { ...env, APP_ENV: "development", STAFF_PASSWORD_PEPPER: "freeze-route-test-pepper-at-least-thirty-two-characters" } as Env;
const context = createRequestContext("development");
type Session = "manager-a" | "manager-b" | "staff" | "center-a" | "center-b" | "no-module";
const principal = (session: Session): AccessPrincipal => ({ userId: session === "manager-b" ? secondActor : actor,
  staffMemberId: null, externalProvider: "local_password", externalSubject: session, email: `${session}@pino.invalid` });
let activeSession: Session = "manager-a";

beforeEach(async () => {
  await db.prepare("DELETE FROM bo_shared_public_view_audit").run();
  await db.prepare("DELETE FROM bo_shared_public_views").run();
  for (const id of [actor, secondActor]) await db.prepare("INSERT OR IGNORE INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
    .bind(id, "2026-10-28T00:00:00.000Z", "2026-10-28T00:00:00.000Z").run();
  // Synthetic auth/session and grant source; real AccessService/kernel and D1 view writes.
  vi.spyOn(StaffPasswordService.prototype, "resolve").mockImplementation(token => {
    activeSession = token as Session;
    return Promise.resolve(principal(activeSession));
  });
  vi.spyOn(AccessRepository.prototype, "listEffectiveGrants").mockImplementation(() => {
    const center = activeSession.startsWith("center-");
    const permissions = ["team.bo.access", ...(activeSession === "no-module" ? [] : ["staff.record.view"]),
      ...(activeSession === "staff" ? [] : ["bo.shared_view.manage"])];
    return Promise.resolve(permissions.map(permissionKey => ({
      roleId: parseCanonicalId<"access_role">("0199dc10-0000-7000-8000-000000000003"),
      roleKey: "freeze-fixture", roleType: "custom", scopeType: center ? "CENTER" : "GLOBAL",
      scopeId: center ? parseCanonicalId(activeSession === "center-a"
        ? "0199dc10-0000-7000-8000-000000000004" : "0199dc10-0000-7000-8000-000000000005") : null,
      permissionKey, surfaceApplicability: "BO", contextualPolicy: null,
    } satisfies EffectiveGrant)));
  });
});
afterEach(() => vi.restoreAllMocks());

async function http(path: string, method = "GET", body?: unknown, session: Session = "manager-a") {
  const response = await teamBoSharedViews(new Request(`https://core.dev.invalid/v1/team/bo/views/${path}`, {
    method, headers: { authorization: `Bearer ${session}`, "x-pino-team-surface": "BO", "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), testEnv, context);
  if (!response) throw Error("Expected Shared Views route");
  return response;
}
async function readData<T>(response: Response): Promise<T> {
  const body: { data: T } = await response.json();
  return body.data;
}

describe("PAP-1107 Freeze persistence and HTTP contract", () => {
  it("round-trips two Manager sessions, replacement updates, rename, reorder and delete", async () => {
    const response = await http("staff", "POST", { name: "Frozen", config: frozen("status") });
    expect(response.status).toBe(201);
    const created = await readData<PublicViewRecord>(response);
    expect(created.config.columns.frozenThrough).toBe("status");
    const list = await readData<PublicViewRecord[]>(await http("staff", "GET", undefined, "manager-b"));
    expect(list[0]).toEqual(created);
    const updated = await readData<PublicViewRecord>(await http(`staff/${created.id}`, "PATCH",
      { expectedVersion: 1, config: frozen("center") }, "manager-b"));
    expect(updated.version).toBe(2);
    expect(updated.config.columns.frozenThrough).toBe("center");
    await expect(http(`staff/${created.id}`, "PATCH", { expectedVersion: 1, config: frozen(null) })).rejects.toMatchObject({ httpStatus: 409 });
    const renamed = await readData<PublicViewRecord>(await http(`staff/${created.id}/rename`, "PATCH", { expectedVersion: 2, name: "Renamed" }));
    expect(renamed.config).toEqual(updated.config);
    const reordered = await readData<PublicViewRecord[]>(await http("staff/reorder", "PUT", { positions: [{ id: created.id, expectedVersion: 3, position: 0 }] }));
    expect(reordered[0]?.config).toEqual(updated.config);
    expect(reordered[0]?.version).toBe(4);
    const stored = await db.prepare("SELECT config_json FROM bo_shared_public_views WHERE id=?").bind(created.id).first<{ config_json: string }>();
    expect(JSON.parse(stored!.config_json)).toEqual(updated.config);
    await expect(http("staff/reorder", "PUT", { positions: [{ id: created.id, expectedVersion: 3, position: 0 }] })).rejects.toMatchObject({ httpStatus: 409 });
    await expect(http(`staff/${created.id}`, "DELETE", { expectedVersion: 3 })).rejects.toMatchObject({ httpStatus: 409 });
    await http(`staff/${created.id}`, "DELETE", { expectedVersion: 4 });
    expect(await service.list("staff")).toEqual([]);
    const audits = await db.prepare("SELECT operation FROM bo_shared_public_view_audit ORDER BY rowid").all<{ operation: string }>();
    expect(audits.results.map(row => row.operation)).toEqual(["create", "update", "rename", "reorder", "delete"]);
  });

  it("preserves Freeze when an older BO client updates unrelated settings at current version", async () => {
    const createdResponse = await http("staff", "POST", { name: "Mixed-version view", config: frozen("status") });
    expect(createdResponse.status).toBe(201);
    const created = await readData<PublicViewRecord>(createdResponse);
    const oldClientConfig = { ...base, search: "revised by legacy manager" };
    const updatedResponse = await http(`staff/${created.id}`, "PATCH",
      { expectedVersion: 1, config: oldClientConfig }, "manager-b");
    const updated = await readData<PublicViewRecord>(updatedResponse);
    expect(updated.version).toBe(2);
    expect(updated.config.search).toBe("revised by legacy manager");
    expect(updated.config.columns.frozenThrough).toBe("status");
    const stored = await db.prepare("SELECT config_json FROM bo_shared_public_views WHERE id=?")
      .bind(created.id).first<{ config_json: string }>();
    const storedConfig: unknown = JSON.parse(stored!.config_json);
    expect(storedConfig).toMatchObject({ columns: { frozenThrough: "status" } });
    const readAgain = await readData<PublicViewRecord[]>(await http("staff", "GET", undefined, "manager-a"));
    expect(readAgain[0]?.config.columns.frozenThrough).toBe("status");

    // A legacy edit may not hide/reorder the retained boundary: reject without mutation.
    const hidden = { ...oldClientConfig, columns: { order: ["name", "center"], visible: ["name", "center"] } };
    await expect(http(`staff/${created.id}`, "PATCH",
      { expectedVersion: 2, config: hidden }, "manager-a")).rejects.toMatchObject({ httpStatus: 400 });
    expect((await service.list("staff"))[0]?.version).toBe(2);
    expect((await service.list("staff"))[0]?.config.columns.frozenThrough).toBe("status");

    await expect(http(`staff/${created.id}`, "PATCH",
      { expectedVersion: 1, config: frozen(null) }, "manager-a")).rejects.toMatchObject({ httpStatus: 409 });
    const cleared = await readData<PublicViewRecord>(await http(`staff/${created.id}`, "PATCH",
      { expectedVersion: 2, config: frozen(null) }, "manager-a"));
    expect(cleared.version).toBe(3);
    expect(cleared.config.columns.frozenThrough).toBeNull();

    const legacy = await service.create("staff", actor, { name: "No legacy Freeze", config: base });
    const legacyUpdated = await service.update("staff", legacy.id, secondActor,
      { expectedVersion: 1, config: oldClientConfig });
    expect(legacyUpdated.config.columns).not.toHaveProperty("frozenThrough");
  });

  it("decodes old stored rows and persists explicit null or omission on replacement update", async () => {
    const old = await service.create("staff", actor, { name: "Legacy", config: base });
    expect((await service.list("staff"))[0]?.config.columns).not.toHaveProperty("frozenThrough");
    await service.update("staff", old.id, actor, { expectedVersion: 1, config: frozen("status") });
    await service.update("staff", old.id, actor, { expectedVersion: 2, config: frozen(null) });
    expect((await service.list("staff"))[0]?.config.columns.frozenThrough).toBeNull();
    await service.update("staff", old.id, actor, { expectedVersion: 3, config: base });
    // Older BO clients must not accidentally remove a stored explicit null either.
    expect((await service.list("staff"))[0]?.config.columns.frozenThrough).toBeNull();
    expect(await service.list("students")).toEqual([]);
    await expect(service.update("students", old.id, actor, { expectedVersion: 4, config: base })).rejects.toMatchObject({ httpStatus: 404 });
  });

  it("rejects Staff writes and center-only/cross-center access without changing saved Freeze", async () => {
    const created = await service.create("staff", actor, { name: "Global metadata", config: frozen("status") });
    for (const session of ["staff", "center-a", "center-b", "no-module"] as const) {
      await expect(http(`staff/${created.id}`, "PATCH", { expectedVersion: 1, config: frozen(null) }, session)).rejects.toMatchObject({ httpStatus: 403 });
      if (session !== "staff") await expect(http("staff", "GET", undefined, session)).rejects.toMatchObject({ httpStatus: 403 });
    }
    const staffRead = await readData<PublicViewRecord[]>(await http("staff", "GET", undefined, "staff"));
    expect(staffRead[0]?.config.columns.frozenThrough).toBe("status");
    expect((await service.list("staff"))[0]?.version).toBe(1);
    expect((await db.prepare("SELECT operation FROM bo_shared_public_view_audit").all()).results).toHaveLength(1);
  });

  it("rejects malformed/hidden/unauthorized Freeze, spoofed scope and over-limit HTTP data", async () => {
    for (const config of [frozen("privateBank"), frozen("unknown"),
      { ...frozen("status"), columns: { ...base.columns, visible: ["name"], frozenThrough: "status" } },
      { ...base, columns: { ...base.columns, frozenThrough: ["status"] } }]) {
      await expect(http("staff", "POST", { name: "Invalid", config })).rejects.toMatchObject({ httpStatus: 400 });
    }
    await expect(http("staff", "POST", { name: "Scope spoof", config: frozen("status"), organizationKey: "OTHER", centerId: "elsewhere" })).rejects.toMatchObject({ httpStatus: 400 });
    await expect(http("staff", "POST", { name: "Large", config: { ...base, search: "x".repeat(35001) } })).rejects.toMatchObject({ httpStatus: 400 });
    expect(await service.list("staff")).toEqual([]);
  });

  it("round-trips the same contract through the existing BO service binding", async () => {
    const created = await executeBoAccessPasswordSession(testEnv, { path: "views/staff", method: "POST", body: { name: "Bound", config: frozen("status") } }, "manager-a");
    expect(created.status).toBe(201);
    const row = (created.body as { data: PublicViewRecord }).data;
    const read = await executeBoAccessPasswordSession(testEnv, { path: "views/staff", method: "GET" }, "manager-b");
    expect((read.body as { data: PublicViewRecord[] }).data[0]?.config).toEqual(row.config);
    const stale = await executeBoAccessPasswordSession(testEnv, { path: `views/staff/${row.id}`, method: "PATCH", body: { expectedVersion: 2, config: frozen(null) } }, "manager-b");
    expect(stale.status).toBe(409);
  });

  it("rejects invalid replacement writes and fails closed on malformed stored Freeze", async () => {
    const created = await service.create("staff", actor, { name: "Valid", config: frozen("status") });
    await expect(service.update("staff", created.id, actor, { expectedVersion: 1, config: frozen("privateBank") })).rejects.toMatchObject({ httpStatus: 400 });
    expect((await service.list("staff"))[0]).toEqual(created);
    await db.prepare("UPDATE bo_shared_public_views SET config_json=? WHERE id=?")
      .bind(JSON.stringify(frozen("privateBank")), created.id).run();
    await expect(service.list("staff")).rejects.toMatchObject({ httpStatus: 400 });
  });
});
