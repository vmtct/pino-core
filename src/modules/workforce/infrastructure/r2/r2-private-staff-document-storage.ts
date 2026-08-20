import type { PrivateStaffDocumentObject, PrivateStaffDocumentStorage } from "../../application/private-staff-document-storage";

export class R2PrivateStaffDocumentStorage implements PrivateStaffDocumentStorage {
  constructor(private readonly bucket: R2Bucket) {}

  async put(input: PrivateStaffDocumentObject): Promise<{ byteSize: number; etag: string }> {
    if (!input.objectKey.startsWith("staff/") || input.objectKey.includes("..")) throw new TypeError("Invalid private staff object key");
    const object = await this.bucket.put(input.objectKey, input.body, {
      httpMetadata: { contentType: input.mimeType, cacheControl: "private, no-store" },
      customMetadata: { sha256: input.sha256 },
    });
    return { byteSize: object.size, etag: object.httpEtag };
  }

  async head(objectKey: string) {
    const object = await this.bucket.head(objectKey);
    return object ? { byteSize: object.size, etag: object.httpEtag, mimeType: object.httpMetadata?.contentType ?? null } : null;
  }

  get(objectKey: string): Promise<R2ObjectBody | null> {
    return this.bucket.get(objectKey);
  }
}
