import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import type { MediaAsset } from "../domain/media-asset";
import type { MediaAssetService } from "./media-asset-service";
import type { ProtectedMemberMediaObject, ProtectedMemberMediaStorage } from "./protected-member-media-storage";

export const PROTECTED_MEMBER_MEDIA_MIME_TYPES = ["image/webp", "image/png", "image/jpeg"] as const;
export type ProtectedMemberMediaMimeType = typeof PROTECTED_MEMBER_MEDIA_MIME_TYPES[number];

export interface UsableProtectedMemberMedia {
  asset: MediaAsset & { mimeType: ProtectedMemberMediaMimeType };
  object: ProtectedMemberMediaObject;
}

export class ProtectedMemberMediaUsabilityService {
  constructor(
    private readonly mediaAssets: Pick<MediaAssetService, "get">,
    private readonly storage: ProtectedMemberMediaStorage,
    private readonly protectedBucketIdentity: string | null,
  ) {}

  async requireUsable(mediaAssetId: CanonicalId<"media_asset">): Promise<UsableProtectedMemberMedia> {
    let asset: MediaAsset | null;
    try {
      asset = await this.mediaAssets.get(mediaAssetId);
    } catch (cause) {
      storageUnavailable(cause);
    }
    if (!asset || asset.objectKey.startsWith("piner/posts/") || asset.status !== "ready" || asset.deliveryClass !== "PROTECTED_MEMBER" || !isAllowedMime(asset.mimeType)) unavailable();
    if (!this.protectedBucketIdentity) storageUnavailable();
    if (asset.bucket !== this.protectedBucketIdentity) unavailable();
    let object: ProtectedMemberMediaObject | null;
    try {
      object = await this.storage.get(asset.objectKey);
    } catch (cause) {
      storageUnavailable(cause);
    }
    if (!object) unavailable();
    if (object.mimeType === null || object.mimeType !== asset.mimeType || !isAllowedMime(object.mimeType)) unavailable();
    if (asset.byteSize === null || object.byteSize === null || asset.byteSize !== object.byteSize) unavailable();
    return { asset: asset as UsableProtectedMemberMedia["asset"], object };
  }
}

export function isAllowedProtectedMemberMediaMime(value: string): value is ProtectedMemberMediaMimeType {
  return isAllowedMime(value);
}

function isAllowedMime(value: string): value is ProtectedMemberMediaMimeType {
  return (PROTECTED_MEMBER_MEDIA_MIME_TYPES as readonly string[]).includes(value);
}

function unavailable(): never {
  throw new DomainError({
    code: ErrorCode.MemberContentMediaUnavailable,
    message: "Protected member media is unavailable",
    category: "not_found",
    httpStatus: 404,
  });
}

function storageUnavailable(cause?: unknown): never {
  throw new DomainError({
    code: ErrorCode.MemberContentMediaStorageUnavailable,
    message: "Protected member media storage is unavailable",
    category: "infrastructure",
    httpStatus: 503,
    retryable: true,
    ...(cause === undefined ? {} : { cause }),
  });
}
