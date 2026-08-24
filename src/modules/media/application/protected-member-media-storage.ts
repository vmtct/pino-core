export interface ProtectedMemberMediaObject {
  body: ReadableStream;
  byteSize: number | null;
  mimeType: string | null;
}

export interface ProtectedMemberMediaStorage {
  get(objectKey: string): Promise<ProtectedMemberMediaObject | null>;
}
