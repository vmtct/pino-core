import type { CanonicalId } from "../../../platform/ids/canonical-id";

export type MediaAssetId = CanonicalId<"media_asset">;
export type MediaProvider = "r2";
export type MediaAssetStatus = "ready" | "archived";
export type MediaDeliveryClass = "PUBLIC" | "PROTECTED_MEMBER";

export interface MediaAsset {
  id: MediaAssetId;
  provider: MediaProvider;
  bucket: string;
  objectKey: string;
  mimeType: string;
  byteSize: number | null;
  width: number | null;
  height: number | null;
  altText: string | null;
  checksumSha256: string | null;
  status: MediaAssetStatus;
  deliveryClass: MediaDeliveryClass;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}
