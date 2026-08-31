-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE practice_resources (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  piano_repertoire_item_id TEXT NOT NULL REFERENCES piano_repertoire_items(id) ON DELETE RESTRICT,
  family TEXT NOT NULL CHECK(family IN ('STARTER','JOURNEY','SPECIALTY')),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
  current_published_version_id TEXT REFERENCES practice_resource_versions(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(piano_repertoire_item_id)
);

CREATE TABLE practice_resource_versions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  resource_id TEXT NOT NULL REFERENCES practice_resources(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK(version_number>0),
  title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
  format_definition TEXT NOT NULL CHECK(format_definition='PIANO_SHEET_176X250_8ROW_V1'),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  published_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  UNIQUE(resource_id,version_number),
  CHECK((status='DRAFT' AND published_at IS NULL AND published_by_user_id IS NULL)
    OR (status='PUBLISHED' AND published_at IS NOT NULL AND published_by_user_id IS NOT NULL))
);
CREATE TABLE practice_pages (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  version_id TEXT NOT NULL REFERENCES practice_resource_versions(id) ON DELETE RESTRICT,
  page_order INTEGER NOT NULL CHECK(page_order>0),
  sheet_media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  worksheet_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(version_id,page_order)
);

CREATE TABLE practice_command_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  command_type TEXT NOT NULL CHECK(command_type IN ('CREATE_RESOURCE','INGEST_MEDIA')),
  idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(command_type,idempotency_key_hash)
);
CREATE INDEX idx_practice_command_receipts_actor
  ON practice_command_receipts(created_by_user_id,created_at);

CREATE UNIQUE INDEX idx_practice_one_draft_per_resource
  ON practice_resource_versions(resource_id) WHERE status='DRAFT';
CREATE INDEX idx_practice_versions_resource
  ON practice_resource_versions(resource_id,version_number,id);
CREATE INDEX idx_practice_pages_version_order
  ON practice_pages(version_id,page_order,id);

CREATE TRIGGER practice_resource_shape_insert BEFORE INSERT ON practice_resources WHEN NOT EXISTS(
  SELECT 1 FROM piano_repertoire_items i WHERE i.id=NEW.piano_repertoire_item_id
    AND i.path_program_id=NEW.path_program_id
    AND ((NEW.family='STARTER' AND i.repertoire_class='KHOI_HANH')
      OR (NEW.family='JOURNEY' AND i.repertoire_class='HANH_TRINH')
      OR (NEW.family='SPECIALTY' AND i.repertoire_class='CHUYEN_DE'))
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_RESOURCE_CONTEXT_INVALID'); END;

CREATE TRIGGER practice_resource_shape_update BEFORE UPDATE OF path_program_id,piano_repertoire_item_id,family ON practice_resources
BEGIN SELECT RAISE(ABORT,'PRACTICE_RESOURCE_CONTEXT_IMMUTABLE'); END;
CREATE TRIGGER practice_page_media_insert BEFORE INSERT ON practice_pages WHEN
  NOT EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.sheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER')
  OR (NEW.worksheet_media_asset_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM media_assets WHERE id=NEW.worksheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER'))
BEGIN SELECT RAISE(ABORT,'PRACTICE_MEDIA_INVALID'); END;

CREATE TRIGGER practice_page_media_update BEFORE UPDATE OF sheet_media_asset_id,worksheet_media_asset_id ON practice_pages WHEN
  NOT EXISTS(SELECT 1 FROM media_assets WHERE id=NEW.sheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER')
  OR (NEW.worksheet_media_asset_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM media_assets WHERE id=NEW.worksheet_media_asset_id AND status='ready' AND delivery_class='PROTECTED_MEMBER'))
BEGIN SELECT RAISE(ABORT,'PRACTICE_MEDIA_INVALID'); END;

CREATE TRIGGER practice_page_published_insert BEFORE INSERT ON practice_pages WHEN
  (SELECT status FROM practice_resource_versions WHERE id=NEW.version_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_page_published_update BEFORE UPDATE ON practice_pages WHEN
  (SELECT status FROM practice_resource_versions WHERE id=OLD.version_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_page_published_delete BEFORE DELETE ON practice_pages WHEN
  (SELECT status FROM practice_resource_versions WHERE id=OLD.version_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_version_update_guard BEFORE UPDATE ON practice_resource_versions WHEN NOT (
  OLD.status='DRAFT' AND NEW.status IN ('DRAFT','PUBLISHED')
  AND NEW.id=OLD.id AND NEW.resource_id=OLD.resource_id AND NEW.version_number=OLD.version_number
  AND NEW.created_by_user_id=OLD.created_by_user_id AND NEW.created_at=OLD.created_at
  AND NEW.revision=OLD.revision+1
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;
CREATE TRIGGER practice_version_delete_guard BEFORE DELETE ON practice_resource_versions
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_resource_pointer_guard BEFORE UPDATE OF current_published_version_id ON practice_resources
WHEN NEW.current_published_version_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM practice_resource_versions v WHERE v.id=NEW.current_published_version_id
    AND v.resource_id=NEW.id AND v.status='PUBLISHED'
)
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISH_INVALID'); END;

CREATE TRIGGER practice_resource_delete_guard BEFORE DELETE ON practice_resources
BEGIN SELECT RAISE(ABORT,'PRACTICE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER practice_media_reference_update BEFORE UPDATE OF status,delivery_class ON media_assets WHEN
  (NEW.status<>'ready' OR NEW.delivery_class<>'PROTECTED_MEMBER') AND EXISTS(
    SELECT 1 FROM practice_pages p WHERE p.sheet_media_asset_id=OLD.id OR p.worksheet_media_asset_id=OLD.id
  )
BEGIN SELECT RAISE(ABORT,'PRACTICE_MEDIA_INVALID'); END;
