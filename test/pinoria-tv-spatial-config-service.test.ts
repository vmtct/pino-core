import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { createRequestContext } from "../src/app/request-context";
import { PinoriaTvSpatialConfigService } from "../src/modules/pinoria/application/pinoria-tv-spatial-config-service";

const context = () => createRequestContext("development");
const validConfig = () => ({
  schemaVersion: 1,
  canvas: { width: 1920, height: 1080 },
  graph: {
    horizontalLanes: [{ id: "main", x1: 0, x2: 1800, y: 900, midLayer: "front" }],
    rawConnectors: [],
  },
  areas: [{ id: "art", laneIds: ["main"], bounds: { x: 0, y: 820, width: 1800, height: 180 }, pathCodes: ["ARTCHITECT"] }],
  emergencePins: [{ id: "entry", areaId: "art", laneId: "main", x: 900, y: 900 }],
});
describe("PAP-664 durable TV config service", () => {
  it("saves immutable draft without changing active TV, then atomically publishes", async () => {
    const service = new PinoriaTvSpatialConfigService(env.DB);
    const center = createCanonicalId<"center">();
    const scope = { kind: "CENTER" as const, centerId: center };
    expect(await service.active(center)).toBeNull();
    const saved = await service.draft(scope, 0, validConfig(), "founder-test", context());
    expect(saved).toMatchObject({ revision: 1, status: "DRAFT" });
    expect(await service.active(center)).toBeNull();
    const published = await service.publish(scope, 1, saved.id, context());
    expect(published).toMatchObject({ appliedVersion: saved.id, revision: 2 });
    const active = await service.active(center);
    expect(active?.scope).toBe(`CENTER:${center}`);
    expect(active?.appliedRevision).toBe(saved.revision);
    expect(active?.configuration.areas[0]?.id).toBe("art");
  });
  it("rejects a stale editor draft CAS without leaving any orphan version", async () => {
    const service = new PinoriaTvSpatialConfigService(env.DB);
    const scope = { kind: "CENTER" as const, centerId: createCanonicalId<"center">() };
    const first = await service.draft(scope, 0, validConfig(), "founder", context());
    expect(first.revision).toBe(1);
    await expect(service.draft(scope, 0, validConfig(), "founder", context())).rejects.toThrow();
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM pinoria_tv_config_versions WHERE scope_key=?").bind(`CENTER:${scope.centerId}`).first<{ n: number }>();
    expect(row?.n).toBe(1);
  });
  it("permits incomplete drafts but never publishes them", async () => {
    const service = new PinoriaTvSpatialConfigService(env.DB);
    const scope = { kind: "CENTER" as const, centerId: createCanonicalId<"center">() };
    const incomplete = await service.draft(scope, 0, { schemaVersion: 1 }, "founder", context());
    await expect(service.publish(scope, 1, incomplete.id, context())).rejects.toMatchObject({ category: "validation" });
    expect(await service.head(scope)).toMatchObject({ revision: 1, active_version_id: null });
  });
  it("supports center override and default fallback without client-local storage", async () => {
    const service = new PinoriaTvSpatialConfigService(env.DB);
    const defaultScope = { kind: "DEFAULT" as const };
    const revision = (await service.head(defaultScope))?.revision ?? 0;
    const draft = await service.draft(defaultScope, revision, validConfig(), "founder", context());
    await service.publish(defaultScope, draft.revision, draft.id, context());
    const center = createCanonicalId<"center">();
    const fallback = await service.active(center);
    expect(fallback?.scope).toBe("DEFAULT");
    expect(fallback?.appliedVersion).toBe(draft.id);
    const overrideScope = { kind: "CENTER" as const, centerId: center };
    const override = await service.draft(overrideScope, 0, { ...validConfig(), areas: [], emergencePins: [] }, "founder", context());
    await service.publish(overrideScope, override.revision, override.id, context());
    expect((await service.active(center))?.appliedVersion).toBe(override.id);
  });
  it("falls back to published default if legacy center active payload fails validation", async () => {
    const service = new PinoriaTvSpatialConfigService(env.DB);
    const defaultScope = { kind: "DEFAULT" as const };
    const revision = (await service.head(defaultScope))?.revision ?? 0;
    const saved = await service.draft(defaultScope, revision, validConfig(), "founder", context());
    await service.publish(defaultScope, saved.revision, saved.id, context());

    const center = createCanonicalId<"center">();
    const versionId = createCanonicalId<"pinoria_tv_config_version">();
    const key = `CENTER:${center}`;
    const now = new Date().toISOString();
    // Model a legacy/imported invalid published payload: normal publish rejects it.
    await env.DB.batch([
      env.DB.prepare("INSERT INTO pinoria_tv_config_heads(scope_key,config_kind,revision,active_version_id,updated_at) VALUES(?,'SPATIAL',1,NULL,?)").bind(key, now),
      env.DB.prepare("INSERT INTO pinoria_tv_config_versions(id,scope_key,config_kind,revision,payload_json,created_by,created_at) VALUES(?,?,'SPATIAL',1,'{}','legacy',?)").bind(versionId, key, now),
    ]);
    await env.DB.prepare("UPDATE pinoria_tv_config_heads SET active_version_id=? WHERE scope_key=?").bind(versionId, key).run();
    const active = await service.active(center);
    expect(active?.scope).toBe("DEFAULT");
    expect(active?.appliedVersion).toBe(saved.id);
  });
  it("reverts by repointing an old immutable revision, without mutating the original", async () => {
    const service = new PinoriaTvSpatialConfigService(env.DB);
    const scope = { kind: "CENTER" as const, centerId: createCanonicalId<"center">() };
    const first = await service.draft(scope, 0, validConfig(), "founder", context());
    await service.publish(scope, first.revision, first.id, context());
    const next = await service.draft(scope, 2, { ...validConfig(), areas: [], emergencePins: [] }, "founder", context());
    await service.publish(scope, next.revision, next.id, context());
    const reverted = await service.revert(scope, 4, first.id, context());
    expect(reverted.revision).toBe(5);
    expect((await service.active(scope.centerId))?.appliedVersion).toBe(first.id);
    const events = await env.DB.prepare("SELECT action FROM audit_events WHERE action = ? ORDER BY occurred_at DESC LIMIT 1").bind("PINORIA_TV_CONFIG_REVERTED").first<{action: string}>();
    expect(events?.action).toBe("PINORIA_TV_CONFIG_REVERTED");
    await expect(env.DB.prepare("UPDATE pinoria_tv_config_versions SET payload_json='{}' WHERE id=?").bind(first.id).run()).rejects.toThrow(/IMMUTABLE/);
  });
});
