PRAGMA foreign_keys = ON;

CREATE TABLE media_assets (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  provider TEXT NOT NULL CHECK (provider = 'r2'),
  bucket TEXT NOT NULL CHECK (length(bucket) BETWEEN 3 AND 64),
  object_key TEXT NOT NULL CHECK (length(object_key) BETWEEN 1 AND 1024),
  mime_type TEXT NOT NULL CHECK (length(mime_type) BETWEEN 3 AND 255),
  byte_size INTEGER CHECK (byte_size IS NULL OR byte_size >= 0),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  alt_text TEXT CHECK (alt_text IS NULL OR length(alt_text) <= 1000),
  checksum_sha256 TEXT CHECK (
    checksum_sha256 IS NULL OR (
      length(checksum_sha256) = 64
      AND checksum_sha256 = lower(checksum_sha256)
      AND checksum_sha256 NOT GLOB '*[^0-9a-f]*'
    )
  ),
  status TEXT NOT NULL CHECK (status IN ('ready', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT CHECK (
    (status = 'ready' AND archived_at IS NULL)
    OR (status = 'archived' AND archived_at IS NOT NULL)
  ),
  UNIQUE (bucket, object_key)
);

CREATE INDEX idx_media_assets_status_created_at
  ON media_assets (status, created_at);
