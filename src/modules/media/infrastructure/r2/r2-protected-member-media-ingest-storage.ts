import type { ProtectedMemberMediaIngestInput, ProtectedMemberMediaIngestStorage } from "../../application/protected-member-media-ingest-storage";

export class R2ProtectedMemberMediaIngestStorage implements ProtectedMemberMediaIngestStorage {
  constructor(private readonly bucket: R2Bucket) {}

  async put(input: ProtectedMemberMediaIngestInput): Promise<void> {
    await this.bucket.put(input.objectKey, input.body, {
      httpMetadata: { contentType: input.mimeType },
    });
  }
}
