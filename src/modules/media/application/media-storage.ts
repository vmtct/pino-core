export type MediaBody = ArrayBuffer | ArrayBufferView | ReadableStream | string;

export interface PutMediaObject {
  objectKey: string;
  body: MediaBody;
  mimeType: string;
  customMetadata?: Readonly<Record<string, string>>;
}

export interface StoredMediaObject {
  objectKey: string;
  byteSize: number;
  etag: string;
  uploadedAt: Date;
  mimeType: string | null;
  customMetadata: Readonly<Record<string, string>>;
}

export interface MediaStorage {
  put(input: PutMediaObject): Promise<StoredMediaObject>;
  head(objectKey: string): Promise<StoredMediaObject | null>;
  getPublicUrl(objectKey: string): string;
}
