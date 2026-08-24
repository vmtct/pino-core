import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createCanonicalId, isCanonicalId } from "../src/platform/ids/canonical-id";
import { D1Executor } from "../src/platform/persistence/d1-executor";
import { publicUrlForMediaAsset, type MediaStorage, type PutMediaObject, type StoredMediaObject } from "../src/modules/media/application/media-storage";
import type { MediaAsset } from "../src/modules/media/domain/media-asset";
import { MediaAssetRepository } from "../src/modules/media/infrastructure/d1/media-asset-repository";
import { R2MediaStorage } from "../src/modules/media/infrastructure/r2/r2-media-storage";

function readyAsset(objectKey = "site/shared/example.webp"): MediaAsset {
  const now = new Date().toISOString();
  return {
    id: createCanonicalId<"media_asset">(),
    provider: "r2",
    bucket: "pino-media",
    objectKey,
    mimeType: "image/webp",
    byteSize: 4,
    width: 1,
    height: 1,
    altText: "Synthetic fixture",
    checksumSha256: "a".repeat(64),
    status: "ready",
    deliveryClass: "PUBLIC",
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
  };
}

describe("media foundation", () => {
  it("uses an opaque canonical UUIDv7 independent of its object key", () => {
    const asset = readyAsset("site/homepage/contact-free-name.webp");
    expect(isCanonicalId(asset.id)).toBe(true);
    expect(asset.id).not.toContain(asset.objectKey);
  });

  it("persists and reads provider-neutral metadata", async () => {
    const repository = new MediaAssetRepository(new D1Executor(env.DB));
    const asset = readyAsset();
    await repository.prepareInsert(asset).run();
    await expect(repository.findById(asset.id)).resolves.toEqual(asset);
  });

  it("enforces one metadata row per bucket and object key", async () => {
    const repository = new MediaAssetRepository(new D1Executor(env.DB));
    const first = readyAsset("site/shared/unique.webp");
    const second = { ...readyAsset(first.objectKey), id: createCanonicalId<"media_asset">() };
    await repository.prepareInsert(first).run();
    await expect(repository.prepareInsert(second).run()).rejects.toThrow(/UNIQUE/);
  });

  it("derives an encoded public URL without persisting it", () => {
    const storage = new R2MediaStorage(env.MEDIA!);
    expect(publicUrlForMediaAsset({ ...readyAsset(), objectKey: "site/shared/a name.webp" }, storage))
      .toBe("https://assets.pinohouse.art/site/shared/a%20name.webp");
    expect(readyAsset()).not.toHaveProperty("publicUrl");
  });

  it("refuses deterministic public URLs for protected member assets", () => {
    const storage = { getPublicUrl: vi.fn(() => "https://assets.pinohouse.art/should-not-run") };
    expect(() => publicUrlForMediaAsset({ ...readyAsset(), deliveryClass: "PROTECTED_MEMBER" }, storage))
      .toThrow(/not eligible for public delivery/);
    expect(storage.getPublicUrl).not.toHaveBeenCalled();
  });

  it("puts and heads objects through the R2 adapter", async () => {
    const storage = new R2MediaStorage(env.MEDIA!);
    const key = `dev/smoke/${createCanonicalId()}.txt`;
    const stored = await storage.put({ objectKey: key, body: "pino", mimeType: "text/plain" });
    expect(stored.objectKey).toBe(key);
    expect(stored.mimeType).toBe("text/plain");
    await expect(storage.head(key)).resolves.toMatchObject({ objectKey: key, byteSize: 4 });
  });

  it("keeps consumers independent from R2 types", async () => {
    class MemoryStorage implements MediaStorage {
      private object: StoredMediaObject | null = null;
      put(input: PutMediaObject): Promise<StoredMediaObject> {
        this.object = { objectKey: input.objectKey, byteSize: 0, etag: "memory", uploadedAt: new Date(0), mimeType: input.mimeType, customMetadata: {} };
        return Promise.resolve(this.object);
      }
      head(): Promise<StoredMediaObject | null> { return Promise.resolve(this.object); }
      delete(): Promise<void> { this.object = null; return Promise.resolve(); }
      getPublicUrl(objectKey: string): string { return `https://media.invalid/${objectKey}`; }
    }
    const storage: MediaStorage = new MemoryStorage();
    await storage.put({ objectKey: "site/about/example.webp", body: "", mimeType: "image/webp" });
    expect(storage.getPublicUrl("site/about/example.webp")).toBe("https://media.invalid/site/about/example.webp");
  });
});
