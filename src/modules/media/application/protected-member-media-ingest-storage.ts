export interface ProtectedMemberMediaIngestInput {
  objectKey: string;
  body: ArrayBuffer;
  mimeType: string;
}

export interface ProtectedMemberMediaIngestStorage {
  put(input: ProtectedMemberMediaIngestInput): Promise<void>;
}
