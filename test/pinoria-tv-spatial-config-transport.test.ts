import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
let access: AccessService, founder: AccessPrincipal, centerId: string;
const graph = () => ({
  schemaVersion: 1, canvas: { width: 1920, height: 1080 },
  graph: { horizontalLanes: [{ id: "walk", x1: 50, x2: 1800, y: 900, midLayer: "front" }], rawConnectors: [] },
  areas: [{ id: "studio", laneIds: ["walk"], bounds: { x: 0, y: 800, width: 1850, height: 200 }, pathCodes: ["ARTCHITECT"] }],
  emergencePins: [{ id: "studio-pin", areaId: "studio", laneId: "walk", x: 750, y: 900 }],
});
const scope = () => ({ kind: "CENTER", centerId });
const call = async (principal: AccessPrincipal, method: string, path: string, body: Record<string, unknown>) =>
  executeBoAccessAsPrincipal(env, { method, path: `pinoria/tv-config/spatial/${path}`, body }, principal);
async function user(suffix: string, permissions: string[]) {
  const userId = createCanonicalId<"access_user">(), at = new Date().toISOString();
  await db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)")
    .bind(userId, at, at).run();
  const roleId = await access.createRole(createRequestContext("development"), founder,
    { roleKey: `pap664-${suffix}-${userId.slice(-8)}`, displayName: `PAP-664 ${suffix}`, permissionKeys: permissions });
  await access.assignRole(createRequestContext("development"), founder, { userId, roleId, scopeType: "GLOBAL", scopeId: null });
  return { userId, staffMemberId: null, externalProvider: "local_password",
    externalSubject: `local-password:${userId}`, email: `pap664-${suffix}@pino.invalid` } as AccessPrincipal;
}
beforeAll(async () => {
  const boot = await ensureFounderBootstrap(db, createRequestContext("development"), "pap664-bo-owner@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  access = new AccessService(db);
  founder = { userId: boot.founderUserId, staffMemberId: null, externalProvider: "local_password",
    externalSubject: `local-password:${boot.founderUserId}`, email: boot.normalizedEmail };
  centerId = createCanonicalId<"center">();
  const at = new Date().toISOString();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'PAP664 Config Center','Asia/Ho_Chi_Minh','active',?,?)")
    .bind(centerId, `pap664-test-${centerId.slice(-8)}`,at,at).run();
});
describe("PAP-664 BO spatial configuration authorization", () => {
  it("denies entry-only users and preserves empty D1 state", async () => {
    const entry = await user("entry", ["team.bo.access"]);
    const r = await call(entry, "POST", "drafts", { scope: scope(), expectedRevision: 0, configuration: graph() });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ error: { code: "ACCESS_PERMISSION_DENIED" } });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM pinoria_tv_config_versions").first<{n:number}>()).toMatchObject({n:0});
  });
  it("keeps draft, publication and active projection behind distinct permissions", async () => {
    const author = await user("author", ["team.bo.access","pinoria.tv.config.view","pinoria.tv.config.manage"]);
    const viewer = await user("viewer", ["team.bo.access","pinoria.tv.config.view"]);
    const publisher = await user("publisher", ["team.bo.access","pinoria.tv.config.view","pinoria.tv.config.publish"]);
    const r = await call(author, "POST", "drafts", { scope: scope(), expectedRevision: 0, configuration: graph() });
    expect(r.status).toBe(201);
    const draft = (r.body as {data:{id:string;revision:number}}).data;
    expect(draft.revision).toBe(1);
    expect((await call(viewer, "GET", "versions", {scope:scope()})).status).toBe(200);
    expect((await call(viewer, "POST", "publish", {scope:scope(),expectedRevision:1,versionId:draft.id})).status).toBe(403);
    expect((await call(author, "POST", "publish", {scope:scope(),expectedRevision:1,versionId:draft.id})).status).toBe(403);
    expect((await call(viewer, "GET", "active", {centerId})).body).toMatchObject({data:null});
    const live = await call(publisher, "POST", "publish", {scope:scope(),expectedRevision:1,versionId:draft.id});
    expect(live.status).toBe(200);
    expect((live.body as {data:{appliedVersion:string}}).data.appliedVersion).toBe(draft.id);
    expect((await call(viewer, "GET", "active", {centerId})).status).toBe(200);
    expect((await call(publisher, "POST", "publish", {scope:scope(),expectedRevision:1,versionId:draft.id})).status).toBe(409);
  });
});
