import type { PrivateStaffDocumentObject, PrivateStaffDocumentStorage } from "../../application/private-staff-document-storage";

export class R2PrivateStaffDocumentStorage implements PrivateStaffDocumentStorage {
  constructor(private readonly bucket: R2Bucket) {}

  async put(input: PrivateStaffDocumentObject): Promise<{ byteSize: number; etag: string }> {
    validateObjectKey(input.objectKey);
    if (!/^[0-9a-f]{64}$/.test(input.sha256) || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(input.mimeType)) throw new TypeError("Invalid private staff document metadata");
    const object = await this.bucket.put(input.objectKey, input.body, {
      httpMetadata: { contentType: input.mimeType, cacheControl: "private, no-store" },
      customMetadata: { sha256: input.sha256 },
    });
    return { byteSize: object.size, etag: object.httpEtag };
  }

  async head(objectKey: string) {
    validateObjectKey(objectKey);
    const object = await this.bucket.head(objectKey);
    return object ? { byteSize: object.size, etag: object.httpEtag, mimeType: object.httpMetadata?.contentType ?? null } : null;
  }

  get(objectKey: string): Promise<R2ObjectBody | null> {
    validateObjectKey(objectKey);
    return this.bucket.get(objectKey);
  }
}

const PRIVATE_KEY = /^staff\/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/government-id\/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-(front|back|unspecified)\.[a-z0-9]+$/;
function validateObjectKey(value: string): void { if (!PRIVATE_KEY.test(value)) throw new TypeError("Invalid private staff object key"); }
