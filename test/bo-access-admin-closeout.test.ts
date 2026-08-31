import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { VerifiedAccessIdentity } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessRequest } from "../src/transport/bo/bo-transport";

const db = env.DB;
let founderIdentity: VerifiedAccessIdentity;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "bo-access-closeout@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  const identity = await db.prepare(`SELECT provider_subject, normalized_email FROM access_user_external_identities WHERE user_id=? AND provider='cloudflare_access'`)
    .bind(bootstrap.founderUserId).first<{ provider_subject: string | null; normalized_email: string }>();
  if (!identity) throw new Error("Founder identity missing");
  founderIdentity = {
    provider: "cloudflare_access",
    subject: identity.provider_subject ?? "bo-access-closeout-subject",
    email: identity.normalized_email,
    issuer: "https://pino.cloudflareaccess.com",
    audience: ["bo"],
    expiresAt: 4_102_444_800,
  };
});

describe("BO Access closeout transport", () => {
  it("supports role detail, optimistic edit, eligible duplication, archive, and bounded audit", async () => {
    const suffix = createCanonicalId<"access_role">().slice(-8);
    const created = await executeBoAccessRequest(env, {
      method: "POST", path: "access/roles",
      body: { roleKey: `closeout-${suffix}`, displayName: "Closeout role", permissionKeys: ["session.roster.view"] },
    }, founderIdentity);
    expect(created.status).toBe(201);
    const roleId = (created.body as { data: { id: string } }).data.id;
    const detail = await executeBoAccessRequest(env, { method: "GET", path: `access/roles/${roleId}` }, founderIdentity);
    const current = (detail.body as { data: { updatedAt: string; permissionKeys: string[] } }).data;
    expect(detail.status).toBe(200);
    expect(current.permissionKeys).toEqual(["session.roster.view"]);
    const updated = await executeBoAccessRequest(env, {
      method: "POST", path: `access/roles/${roleId}/update`,
      body: { displayName: "Closeout role reviewed", permissionKeys: ["session.roster.view", "session.evidence.submit"], expectedUpdatedAt: current.updatedAt },
    }, founderIdentity);
    expect(updated.status).toBe(200);
    const duplicate = await executeBoAccessRequest(env, {
      method: "POST", path: `access/roles/${roleId}/duplicate`,
      body: { roleKey: `closeout-copy-${suffix}`, displayName: "Closeout role copy" },
    }, founderIdentity);
    expect(duplicate.status).toBe(201);
    const duplicateId = (duplicate.body as { data: { id: string } }).data.id;
    const duplicateDetail = await executeBoAccessRequest(env, { method: "GET", path: `access/roles/${duplicateId}` }, founderIdentity);
    expect(duplicateDetail.body).toMatchObject({ data: { permissionKeys: ["session.evidence.submit", "session.roster.view"] } });
    const archived = await executeBoAccessRequest(env, { method: "POST", path: `access/roles/${roleId}/archive`, body: {} }, founderIdentity);
    expect(archived.status).toBe(200);
    const audit = await executeBoAccessRequest(env, { method: "GET", path: "access/audit", body: { limit: 25 } }, founderIdentity);
    expect(audit.status).toBe(200);
    const actions = (audit.body as { data: Array<{ action: string }> }).data.map((event) => event.action);
    expect(actions).toEqual(expect.arrayContaining(["ACCESS_ROLE_CREATED", "ACCESS_ROLE_UPDATED", "ACCESS_ROLE_ARCHIVED"]));
  });

  it("rejects an invalid audit limit before reading audit state", async () => {
    const response = await executeBoAccessRequest(env, { method: "GET", path: "access/audit", body: { limit: 251 } }, founderIdentity);
    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: { code: "PLATFORM_INVALID_INPUT" } });
  });
});
