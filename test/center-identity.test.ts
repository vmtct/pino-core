import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { CenterService } from "../src/modules/center/application/center-service";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { validateCenterTimeZone } from "../src/modules/center/domain/center";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createCanonicalId, isCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const repository = new D1CenterRepository(db);
const service = new CenterService(repository);
const inactiveCenterId = createCanonicalId<"center">();

describe("Center Identity", () => {
  beforeAll(async () => {
    await ensureInitialCenter(repository, new Date("2026-08-20T00:00:00.000Z"));
    const at = new Date("2026-08-20T00:00:00.000Z").toISOString();
    await db.prepare(`
      INSERT INTO centers(id, center_key, display_name, time_zone, status, created_at, updated_at)
      VALUES (?, 'historical-center', 'Historical Center', 'Asia/Ho_Chi_Minh', 'inactive', ?, ?)
    `).bind(inactiveCenterId, at, at).run();
  });

  it("bootstraps the approved active Cần Thơ Center idempotently with a canonical UUIDv7 ID", async () => {
    const first = await ensureInitialCenter(repository, new Date("2026-08-20T00:00:01.000Z"));
    const retry = await ensureInitialCenter(repository, new Date("2026-08-20T00:00:02.000Z"));
    const count = await db.prepare("SELECT count(*) count FROM centers WHERE center_key = 'can-tho'").first<{ count: number }>();

    expect(retry.id).toBe(first.id);
    expect(isCanonicalId(first.id)).toBe(true);
    expect(first).toMatchObject({
      key: "can-tho",
      displayName: "Cần Thơ",
      timeZone: "Asia/Ho_Chi_Minh",
      status: "active",
    });
    expect(Number(count?.count)).toBe(1);
  });

  it("converges concurrent bootstrap retries on one canonical Center", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => ensureInitialCenter(
        repository,
        new Date(`2026-08-20T00:01:0${index}.000Z`),
      )),
    );
    const ids = new Set(results.map((center) => center.id));
    const count = await db.prepare("SELECT count(*) count FROM centers WHERE center_key = 'can-tho'").first<{ count: number }>();

    expect(ids.size).toBe(1);
    expect(Number(count?.count)).toBe(1);
  });

  it("rejects a conflicting canonical meaning for the bootstrap key", async () => {
    await db.prepare("UPDATE centers SET display_name = 'Conflicting Center' WHERE center_key = 'can-tho'").run();
    try {
      await expect(ensureInitialCenter(repository)).rejects.toMatchObject({ code: "CENTER_BOOTSTRAP_CONFLICT" });
    } finally {
      await db.prepare("UPDATE centers SET display_name = 'Cần Thơ' WHERE center_key = 'can-tho'").run();
    }
  });

  it("rejects invalid IANA time zones with a stable error", () => {
    expect(() => validateCenterTimeZone("PINO/Can-Tho")).toThrowError(expect.objectContaining({ code: "CENTER_TIME_ZONE_INVALID" }));
    expect(validateCenterTimeZone("Asia/Ho_Chi_Minh")).toBe("Asia/Ho_Chi_Minh");
  });

  it("gets active and inactive Centers by canonical ID without treating display name as identity", async () => {
    const active = await ensureInitialCenter(repository);

    await expect(service.getCenter(active.id)).resolves.toMatchObject({ status: "active" });
    await expect(service.getCenter(inactiveCenterId)).resolves.toMatchObject({ status: "inactive" });
    await db.prepare("UPDATE centers SET display_name = 'Historical Center Renamed' WHERE id = ?").bind(inactiveCenterId).run();
    await expect(service.getCenter(inactiveCenterId)).resolves.toMatchObject({ id: inactiveCenterId, displayName: "Historical Center Renamed" });
  });

  it("returns stable missing and inactive outcomes from requireActiveCenter", async () => {
    const missingId = createCanonicalId<"center">();

    await expect(service.getCenter(missingId)).resolves.toBeNull();
    await expect(service.requireActiveCenter(missingId)).rejects.toMatchObject({ code: "CENTER_NOT_FOUND" });
    await expect(service.requireActiveCenter(parseCanonicalId<"center">(inactiveCenterId))).rejects.toMatchObject({ code: "CENTER_INACTIVE" });
  });

  it("lists active Centers only", async () => {
    const centers = await service.listActiveCenters();
    expect(centers.map((center) => center.key)).toContain("can-tho");
    expect(centers.every((center) => center.status === "active")).toBe(true);
    expect(centers.map((center) => center.key)).not.toContain("historical-center");
  });
});
