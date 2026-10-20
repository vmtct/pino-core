import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { PinoriaTvProjectionPolicyService } from "../src/modules/pinoria/application/pinoria-tv-projection-policy-service";
import { safeDefaultTvProjectionPolicy } from "../src/modules/pinoria/domain/pinoria-tv-projection-policy";

const ctx = () => createRequestContext("development");
const centerScope = () => ({ kind: "CENTER" as const, centerId: createCanonicalId<"center">() });
describe("PAP-660 canonical versioned projection policy", () => {
  it("returns privacy-safe default without any published config", async () => {
    const service = new PinoriaTvProjectionPolicyService(env.DB);
    const active = await service.active(createCanonicalId<"center">());
    expect(active).toMatchObject({
      scope: "SAFE_DEFAULT", appliedVersion: null,
      configuration: { schemaVersion: 1, visibleContext: { pls: false, fruit: false, room: false } },
    });
  });
  it("drafts without activating, publishes valid content and reverts immutable history", async () => {
    const service = new PinoriaTvProjectionPolicyService(env.DB);
    const scope = centerScope();
    const original = safeDefaultTvProjectionPolicy();
    const draft = await service.draft(scope, 0, original, "founder", ctx());
    expect(draft.revision).toBe(1);
    expect((await service.active(scope.centerId)).scope).toBe("SAFE_DEFAULT");
    await service.publish(scope, draft.revision, draft.id, ctx());
    expect((await service.active(scope.centerId)).appliedVersion).toBe(draft.id);

    const nextPolicy = safeDefaultTvProjectionPolicy();
    nextPolicy.visibleContext.room = true;
    const next = await service.draft(scope, 2, nextPolicy, "founder", ctx());
    await service.publish(scope, next.revision, next.id, ctx());
    expect((await service.active(scope.centerId)).configuration.visibleContext.room).toBe(true);
    await service.revert(scope, 4, draft.id, ctx());
    expect((await service.active(scope.centerId)).configuration.visibleContext.room).toBe(false);
    const all = await service.versions(scope);
    expect(all).toHaveLength(2);
    await expect(env.DB.prepare("UPDATE pinoria_tv_config_versions SET payload_json='{}' WHERE id=?")
      .bind(draft.id).run()).rejects.toThrow(/IMMUTABLE/);
  });
  it("rejects invalid publish and stale editor CAS without an orphan version", async () => {
    const service = new PinoriaTvProjectionPolicyService(env.DB);
    const scope = centerScope();
    const bad = await service.draft(scope, 0, { schemaVersion: 1 }, "founder", ctx());
    await expect(service.publish(scope, bad.revision, bad.id, ctx()))
      .rejects.toMatchObject({ category: "validation" });
    await expect(service.draft(scope, 0, safeDefaultTvProjectionPolicy(), "founder", ctx()))
      .rejects.toMatchObject({ category: "conflict" });
    expect((await service.head(scope))?.active_version_id).toBeNull();
  });
  it("falls back to default when center override is corrupt and never leaks a corrupt policy", async () => {
    const service = new PinoriaTvProjectionPolicyService(env.DB);
    const defaultScope = { kind: "DEFAULT" as const };
    const current = (await service.head(defaultScope))?.revision ?? 0;
    const draft = await service.draft(defaultScope, current, safeDefaultTvProjectionPolicy(), "founder", ctx());
    await service.publish(defaultScope, draft.revision, draft.id, ctx());
    const center = createCanonicalId<"center">();
    const now = new Date().toISOString();
    const key = "CENTER:" + center, version = createCanonicalId<"pinoria_tv_config_version">();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO pinoria_tv_config_heads(scope_key,config_kind,revision,active_version_id,updated_at) VALUES(?,'PROJECTION_POLICY',1,NULL,?)").bind(key,now),
      env.DB.prepare("INSERT INTO pinoria_tv_config_versions(id,scope_key,config_kind,revision,payload_json,created_by,created_at) VALUES(?,?,'PROJECTION_POLICY',1,'{}','legacy',?)").bind(version,key,now),
    ]);
    await env.DB.prepare("UPDATE pinoria_tv_config_heads SET active_version_id=? WHERE scope_key=? AND config_kind='PROJECTION_POLICY'")
      .bind(version,key).run();
    expect(await service.active(center)).toMatchObject({
      scope: "DEFAULT", appliedVersion: draft.id, configuration: { visibleContext: { pls: false } },
    });
  });
  it("keeps spatial and policy revisions independent in the same canonical table", async () => {
    const service = new PinoriaTvProjectionPolicyService(env.DB);
    const scope = centerScope();
    const saved = await service.draft(scope, 0, safeDefaultTvProjectionPolicy(), "founder", ctx());
    const records = await env.DB.prepare("SELECT config_kind FROM pinoria_tv_config_versions WHERE id=?")
      .bind(saved.id).first<{config_kind:string}>();
    expect(records?.config_kind).toBe("PROJECTION_POLICY");
    const spatial = await env.DB.prepare("SELECT COUNT(*) n FROM pinoria_tv_config_heads WHERE scope_key=? AND config_kind='SPATIAL'")
      .bind("CENTER:"+scope.centerId).first<{n:number}>();
    expect(spatial?.n).toBe(0);
  });
});
