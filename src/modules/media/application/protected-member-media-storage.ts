export interface ProtectedMemberMediaObject {
  body: ReadableStream;
  byteSize: number | null;
  mimeType: string | null;
  etag: string;
  version: string;
}

export interface ProtectedMemberMediaStorage {
  get(objectKey: string): Promise<ProtectedMemberMediaObject | null>;
}
