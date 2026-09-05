import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "bo-access-closeout@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  founder = {
    userId: bootstrap.founderUserId,
    staffMemberId: null,
    externalProvider: "local_password",
    externalSubject: `local-password:${bootstrap.founderUserId}`,
    email: bootstrap.normalizedEmail,
  };
});

describe("BO Access closeout transport", () => {
  it("supports role detail, optimistic edit, eligible duplication, archive, and bounded audit", async () => {
    const suffix = createCanonicalId<"access_role">().slice(-8);
    const created = await executeBoAccessAsPrincipal(env, {
      method: "POST", path: "access/roles",
      body: { roleKey: `closeout-${suffix}`, displayName: "Closeout role", permissionKeys: ["session.roster.view"] },
    }, founder);
    expect(created.status).toBe(201);
    const roleId = (created.body as { data: { id: string } }).data.id;
    const detail = await executeBoAccessAsPrincipal(env, { method: "GET", path: `access/roles/${roleId}` }, founder);
    const current = (detail.body as { data: { updatedAt: string; permissionKeys: string[] } }).data;
    expect(detail.status).toBe(200);
    expect(current.permissionKeys).toEqual(["session.roster.view"]);
    const updated = await executeBoAccessAsPrincipal(env, {
      method: "POST", path: `access/roles/${roleId}/update`,
      body: { displayName: "Closeout role reviewed", permissionKeys: ["session.roster.view", "session.evidence.submit"], expectedUpdatedAt: current.updatedAt },
    }, founder);
    expect(updated.status).toBe(200);
    const duplicate = await executeBoAccessAsPrincipal(env, {
      method: "POST", path: `access/roles/${roleId}/duplicate`,
      body: { roleKey: `closeout-copy-${suffix}`, displayName: "Closeout role copy" },
    }, founder);
    expect(duplicate.status).toBe(201);
    const duplicateId = (duplicate.body as { data: { id: string } }).data.id;
    const duplicateDetail = await executeBoAccessAsPrincipal(env, { method: "GET", path: `access/roles/${duplicateId}` }, founder);
    expect(duplicateDetail.body).toMatchObject({ data: { permissionKeys: ["session.evidence.submit", "session.roster.view"] } });
    const archived = await executeBoAccessAsPrincipal(env, { method: "POST", path: `access/roles/${roleId}/archive`, body: {} }, founder);
    expect(archived.status).toBe(200);
    const audit = await executeBoAccessAsPrincipal(env, { method: "GET", path: "access/audit", body: { limit: 25 } }, founder);
    expect(audit.status).toBe(200);
    const actions = (audit.body as { data: Array<{ action: string }> }).data.map((event) => event.action);
    expect(actions).toEqual(expect.arrayContaining(["ACCESS_ROLE_CREATED", "ACCESS_ROLE_UPDATED", "ACCESS_ROLE_ARCHIVED"]));
  });

  it("rejects an invalid audit limit before reading audit state", async () => {
    const response = await executeBoAccessAsPrincipal(env, { method: "GET", path: "access/audit", body: { limit: 251 } }, founder);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: { code: "PLATFORM_INVALID_INPUT" } });
  });
});
