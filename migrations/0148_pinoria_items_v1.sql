-- PAP-1119 PNR-ITEM/V1.  This is deliberately independent of the legacy
-- pinoria_wearable_* catalog: an Item owns one composited asset and transform.
CREATE TABLE pinoria_items (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  item_key TEXT NOT NULL UNIQUE CHECK(length(trim(item_key)) BETWEEN 1 AND 120 AND item_key=lower(item_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 160),
  item_type TEXT NOT NULL CHECK(item_type IN ('WEARABLE','ACCESSORY')),
  slot TEXT NOT NULL CHECK(slot IN ('HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK')),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','UNPUBLISHED')),
  asset_key TEXT NOT NULL UNIQUE CHECK(length(trim(asset_key)) BETWEEN 1 AND 1024 AND asset_key GLOB 'pinoria/item/uploads/*'),
  asset_mime_type TEXT NOT NULL CHECK(asset_mime_type IN ('image/png','image/webp')),
  asset_byte_size INTEGER NOT NULL CHECK(asset_byte_size BETWEEN 1 AND 10485760),
  asset_sha256 TEXT NOT NULL CHECK(length(asset_sha256)=64 AND lower(asset_sha256)=asset_sha256),
  position_x REAL NOT NULL CHECK(position_x>=-1 AND position_x<=1),
  position_y REAL NOT NULL CHECK(position_y>=-1 AND position_y<=1),
  scale REAL NOT NULL CHECK(scale>0 AND scale<=10),
  rotation_degrees REAL CHECK(rotation_degrees IS NULL OR (rotation_degrees>=-360 AND rotation_degrees<=360)),
  revision INTEGER NOT NULL CHECK(revision>0),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  unpublished_at TEXT,
  CHECK((status='PUBLISHED' AND published_at IS NOT NULL AND unpublished_at IS NULL) OR (status IN ('DRAFT','UNPUBLISHED') AND published_at IS NULL))
);

CREATE TABLE pinoria_item_revisions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  item_id TEXT NOT NULL REFERENCES pinoria_items(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL CHECK(revision>0),
  action TEXT NOT NULL CHECK(action IN ('CREATED','UPDATED','PUBLISHED','UNPUBLISHED')),
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(item_id,revision)
);
CREATE INDEX idx_pinoria_item_revisions_item ON pinoria_item_revisions(item_id,revision DESC);
CREATE TRIGGER pinoria_item_revision_must_match_current
BEFORE INSERT ON pinoria_item_revisions
WHEN NEW.revision<>(SELECT revision FROM pinoria_items WHERE id=NEW.item_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_ITEM_STALE_REVISION'); END;

CREATE TABLE pinoria_item_command_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  command_scope TEXT NOT NULL CHECK(command_scope IN ('CREATE','UPDATE','PUBLISH','UNPUBLISH')),
  idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(command_scope,idempotency_key_hash)
);
