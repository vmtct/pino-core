import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import type { MediaAsset, MediaAssetId } from "../domain/media-asset";

interface MediaAssetRow {
  id: string;
  provider: "r2";
  bucket: string;
  object_key: string;
  mime_type: string;
  byte_size: number | null;
  width: number | null;
  height: number | null;
  alt_text: string | null;
  checksum_sha256: string | null;
  status: "ready" | "archived";
  delivery_class: "PUBLIC" | "PROTECTED_MEMBER";
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export class MediaAssetService {
  constructor(private readonly db: D1Database) {}

  async get(id: MediaAssetId): Promise<MediaAsset | null> {
    const row = await this.db.prepare("SELECT * FROM media_assets WHERE id=? AND substr(object_key,1,12)<>'piner/posts/'").bind(id).first<MediaAssetRow>();
    return row ? map(row) : null;
  }
}

function map(row: MediaAssetRow): MediaAsset {
  return {
    id: parseCanonicalId<"media_asset">(row.id),
    provider: row.provider,
    bucket: row.bucket,
    objectKey: row.object_key,
    mimeType: row.mime_type,
    byteSize: row.byte_size,
    width: row.width,
    height: row.height,
    altText: row.alt_text,
    checksumSha256: row.checksum_sha256,
    status: row.status,
    deliveryClass: row.delivery_class,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}
