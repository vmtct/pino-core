import { parseCanonicalId } from "../../../../platform/ids/canonical-id";
import type { SqlExecutor } from "../../../../platform/persistence/sql-executor";
import type { MediaAsset } from "../../domain/media-asset";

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

export class MediaAssetRepository {
  constructor(readonly executor: SqlExecutor) {}

  prepareInsert(asset: MediaAsset): D1PreparedStatement {
    return this.executor.prepare(`
      INSERT INTO media_assets (
        id, provider, bucket, object_key, mime_type, byte_size, width, height,
        alt_text, checksum_sha256, status, delivery_class, created_at, updated_at, archived_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      asset.id, asset.provider, asset.bucket, asset.objectKey, asset.mimeType,
      asset.byteSize, asset.width, asset.height, asset.altText, asset.checksumSha256,
      asset.status, asset.deliveryClass, asset.createdAt, asset.updatedAt, asset.archivedAt,
    );
  }

  async findById(id: string): Promise<MediaAsset | null> {
    const row = await this.executor.prepare("SELECT * FROM media_assets WHERE id = ?")
      .bind(id).first<MediaAssetRow>();
    return row ? mapRow(row) : null;
  }
}

function mapRow(row: MediaAssetRow): MediaAsset {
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
