import type { MediaStorage, PutMediaObject, StoredMediaObject } from "../../application/media-storage";

const DEFAULT_PUBLIC_ORIGIN = "https://assets.pinohouse.art";

export class R2MediaStorage implements MediaStorage {
  constructor(
    private readonly bucket: R2Bucket,
    private readonly publicOrigin = DEFAULT_PUBLIC_ORIGIN,
  ) {}

  async put(input: PutMediaObject): Promise<StoredMediaObject> {
    assertObjectKey(input.objectKey);
    const stored = await this.bucket.put(input.objectKey, input.body, {
      httpMetadata: { contentType: input.mimeType },
      ...(input.customMetadata ? { customMetadata: { ...input.customMetadata } } : {}),
    });
    return toStoredMediaObject(stored);
  }

  async head(objectKey: string): Promise<StoredMediaObject | null> {
    assertObjectKey(objectKey);
    const stored = await this.bucket.head(objectKey);
    return stored ? toStoredMediaObject(stored) : null;
  }

  getPublicUrl(objectKey: string): string {
    assertObjectKey(objectKey);
    const encodedKey = objectKey.split("/").map(encodeURIComponent).join("/");
    return `${this.publicOrigin.replace(/\/$/, "")}/${encodedKey}`;
  }
}

function toStoredMediaObject(object: R2Object): StoredMediaObject {
  return {
    objectKey: object.key,
    byteSize: object.size,
    etag: object.httpEtag,
    uploadedAt: object.uploaded,
    mimeType: object.httpMetadata?.contentType ?? null,
    customMetadata: object.customMetadata ?? {},
  };
}

function assertObjectKey(objectKey: string): void {
  if (
    objectKey.length === 0
    || objectKey.length > 1024
    || objectKey.startsWith("/")
    || objectKey.endsWith("/")
    || objectKey.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new TypeError("Media object key must be a non-empty relative path without dot segments");
  }
}
