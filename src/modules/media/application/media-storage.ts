import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { MediaAsset } from "../domain/media-asset";

export type MediaBody = ArrayBuffer | ArrayBufferView | ReadableStream | string;

export interface PutMediaObject {
  objectKey: string;
  body: MediaBody;
  mimeType: string;
  customMetadata?: Readonly<Record<string, string>>;
  cacheControl?: string;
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
  delete(objectKey: string): Promise<void>;
  getPublicUrl(objectKey: string): string;
}

export function publicUrlForMediaAsset(asset: MediaAsset, storage: Pick<MediaStorage, "getPublicUrl">): string {
  if (asset.deliveryClass !== "PUBLIC") {
    throw new DomainError({
      code: ErrorCode.MediaPublicDeliveryDenied,
      message: "The Media Asset is not eligible for public delivery",
      category: "forbidden",
      httpStatus: 403,
    });
  }
  return storage.getPublicUrl(asset.objectKey);
}

export function resolvePublicMediaUrl(objectKey: string, publicOrigin = "https://assets.pinohouse.art"): string {
  const encodedKey = objectKey.split("/").map(encodeURIComponent).join("/");
  return `${publicOrigin.replace(/\/$/, "")}/${encodedKey}`;
}
