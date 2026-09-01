import type { ProtectedMemberMediaObject, ProtectedMemberMediaStorage } from "../../application/protected-member-media-storage";

export class R2ProtectedMemberMediaStorage implements ProtectedMemberMediaStorage {
  constructor(private readonly bucket: R2Bucket) {}

  async get(objectKey: string): Promise<ProtectedMemberMediaObject | null> {
    assertObjectKey(objectKey);
    const object = await this.bucket.get(objectKey);
    if (!object || !("body" in object)) return null;
    return {
      body: object.body,
      byteSize: object.size,
      mimeType: object.httpMetadata?.contentType ?? null,
      etag: object.etag,
      version: object.version,
    };
  }
}

function assertObjectKey(objectKey: string): void {
  if (
    objectKey.length === 0
    || objectKey.length > 1024
    || objectKey.startsWith("/")
    || objectKey.endsWith("/")
    || objectKey.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) throw new TypeError("Media object key must be a non-empty relative path without dot segments");
}
