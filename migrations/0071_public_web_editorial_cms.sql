-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE web_cms_manifests (
  site TEXT PRIMARY KEY NOT NULL CHECK(site IN ('PINOHOUSE','TOPPI','AFTERWORK')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  synced_at TEXT,
  synced_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT
);

INSERT INTO web_cms_manifests(site) VALUES ('PINOHOUSE'),('TOPPI'),('AFTERWORK');

CREATE TABLE web_cms_slots (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  site TEXT NOT NULL REFERENCES web_cms_manifests(site) ON DELETE RESTRICT,
  page TEXT NOT NULL CHECK(length(page) BETWEEN 1 AND 96),
  slot_key TEXT NOT NULL CHECK(length(slot_key) BETWEEN 1 AND 128),
  content_kind TEXT NOT NULL CHECK(content_kind IN ('HEADING','BODY','LABEL','CTA_LABEL','SEO_TITLE','SEO_DESCRIPTION','IMAGE')),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','RETIRED')),
  fallback_text_vi TEXT,
  fallback_text_en TEXT,
  fallback_media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  fallback_alt_vi TEXT,
  fallback_alt_en TEXT,
  current_revision INTEGER NOT NULL DEFAULT 0 CHECK(current_revision >= 0),
  current_draft_revision_id TEXT REFERENCES web_cms_revisions(id) ON DELETE RESTRICT,
  current_published_revision_id TEXT REFERENCES web_cms_revisions(id) ON DELETE RESTRICT,
  registered_at TEXT NOT NULL,
  registered_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL,
  retired_at TEXT,
  CHECK(
    (content_kind='IMAGE' AND fallback_text_vi IS NULL AND fallback_text_en IS NULL
      AND fallback_media_asset_id IS NOT NULL
      AND length(trim(fallback_alt_vi)) BETWEEN 1 AND 1000
      AND length(trim(fallback_alt_en)) BETWEEN 1 AND 1000)
    OR
    (content_kind<>'IMAGE' AND fallback_media_asset_id IS NULL
      AND fallback_alt_vi IS NULL AND fallback_alt_en IS NULL
      AND fallback_text_vi IS NOT NULL AND fallback_text_en IS NOT NULL
      AND length(fallback_text_vi) <= 20000 AND length(fallback_text_en) <= 20000)
  ),
  CHECK((status='ACTIVE' AND retired_at IS NULL) OR (status='RETIRED' AND retired_at IS NOT NULL)),
  UNIQUE(site,page,slot_key)
);

CREATE INDEX idx_web_cms_slots_registry ON web_cms_slots(site,status,page,slot_key);

CREATE TABLE web_cms_revisions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  slot_id TEXT NOT NULL REFERENCES web_cms_slots(id) ON DELETE RESTRICT,
  revision_number INTEGER NOT NULL CHECK(revision_number >= 1),
  revision_state TEXT NOT NULL CHECK(revision_state IN ('DRAFT','PUBLISHED')),
  text_vi TEXT,
  text_en TEXT,
  media_asset_id TEXT REFERENCES media_assets(id) ON DELETE RESTRICT,
  alt_vi TEXT,
  alt_en TEXT,
  rollback_source_revision_id TEXT REFERENCES web_cms_revisions(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  published_at TEXT,
  CHECK(
    (media_asset_id IS NULL AND alt_vi IS NULL AND alt_en IS NULL
      AND (text_vi IS NOT NULL OR text_en IS NOT NULL)
      AND length(text_vi) <= 20000 AND length(text_en) <= 20000)
    OR
    (text_vi IS NULL AND text_en IS NULL AND media_asset_id IS NOT NULL
      AND length(trim(alt_vi)) BETWEEN 1 AND 1000
      AND length(trim(alt_en)) BETWEEN 1 AND 1000)
  ),
  CHECK((revision_state='DRAFT' AND published_at IS NULL) OR (revision_state='PUBLISHED' AND published_at IS NOT NULL)),
  UNIQUE(slot_id,revision_number)
);

CREATE INDEX idx_web_cms_revisions_history ON web_cms_revisions(slot_id,revision_number DESC);

CREATE TABLE web_cms_command_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  command_scope TEXT NOT NULL CHECK(command_scope IN ('web_cms.manifest.sync','web_cms.draft.save','web_cms.slot.publish','web_cms.slot.rollback')),
  idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  site TEXT NOT NULL REFERENCES web_cms_manifests(site) ON DELETE RESTRICT,
  slot_id TEXT REFERENCES web_cms_slots(id) ON DELETE RESTRICT,
  expected_revision INTEGER NOT NULL CHECK(expected_revision >= 0),
  committed_revision INTEGER NOT NULL CHECK(committed_revision=expected_revision+1),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  completed_at TEXT NOT NULL,
  completed_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  UNIQUE(command_scope,idempotency_key_hash),
  CHECK((command_scope='web_cms.manifest.sync' AND slot_id IS NULL) OR (command_scope<>'web_cms.manifest.sync' AND slot_id IS NOT NULL))
);

CREATE INDEX idx_web_cms_receipts_slot ON web_cms_command_receipts(slot_id,completed_at);

CREATE TRIGGER web_cms_receipt_revision_guard BEFORE INSERT ON web_cms_command_receipts
WHEN (
  NEW.command_scope='web_cms.manifest.sync'
  AND NOT EXISTS(SELECT 1 FROM web_cms_manifests WHERE site=NEW.site AND revision=NEW.expected_revision)
) OR (
  NEW.command_scope<>'web_cms.manifest.sync'
  AND NOT EXISTS(SELECT 1 FROM web_cms_slots WHERE id=NEW.slot_id AND site=NEW.site AND status='ACTIVE' AND current_revision=NEW.expected_revision)
)
BEGIN SELECT RAISE(ABORT,'WEB_CMS_STALE_REVISION'); END;

CREATE TRIGGER web_cms_slot_fallback_media_insert BEFORE INSERT ON web_cms_slots
WHEN NEW.content_kind='IMAGE' AND NOT EXISTS(
  SELECT 1 FROM media_assets WHERE id=NEW.fallback_media_asset_id AND status='ready' AND delivery_class='PUBLIC' AND mime_type LIKE 'image/%'
)
BEGIN SELECT RAISE(ABORT,'WEB_CMS_MEDIA_INVALID'); END;

CREATE TRIGGER web_cms_slot_fallback_media_update BEFORE UPDATE OF fallback_media_asset_id ON web_cms_slots
WHEN NEW.content_kind='IMAGE' AND NOT EXISTS(
  SELECT 1 FROM media_assets WHERE id=NEW.fallback_media_asset_id AND status='ready' AND delivery_class='PUBLIC' AND mime_type LIKE 'image/%'
)
BEGIN SELECT RAISE(ABORT,'WEB_CMS_MEDIA_INVALID'); END;

CREATE TRIGGER web_cms_revision_shape_guard BEFORE INSERT ON web_cms_revisions
WHEN NOT EXISTS(
  SELECT 1 FROM web_cms_slots s WHERE s.id=NEW.slot_id AND (
    (s.content_kind='IMAGE' AND NEW.media_asset_id IS NOT NULL AND NEW.text_vi IS NULL AND NEW.text_en IS NULL)
    OR (s.content_kind<>'IMAGE' AND NEW.media_asset_id IS NULL AND NEW.alt_vi IS NULL AND NEW.alt_en IS NULL)
  )
)
BEGIN SELECT RAISE(ABORT,'WEB_CMS_INVALID_VALUE'); END;

CREATE TRIGGER web_cms_revision_media_guard BEFORE INSERT ON web_cms_revisions
WHEN NEW.media_asset_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM media_assets WHERE id=NEW.media_asset_id AND status='ready' AND delivery_class='PUBLIC' AND mime_type LIKE 'image/%'
)
BEGIN SELECT RAISE(ABORT,'WEB_CMS_MEDIA_INVALID'); END;

CREATE TRIGGER web_cms_slot_identity_immutable BEFORE UPDATE OF site,page,slot_key,content_kind ON web_cms_slots
WHEN NEW.site<>OLD.site OR NEW.page<>OLD.page OR NEW.slot_key<>OLD.slot_key OR NEW.content_kind<>OLD.content_kind
BEGIN SELECT RAISE(ABORT,'WEB_CMS_SLOT_IDENTITY_IMMUTABLE'); END;

CREATE TRIGGER web_cms_slot_retirement_final BEFORE UPDATE OF status ON web_cms_slots
WHEN OLD.status='RETIRED' AND NEW.status<>'RETIRED'
BEGIN SELECT RAISE(ABORT,'WEB_CMS_SLOT_RETIRED'); END;

CREATE TRIGGER web_cms_slot_revision_pointer_guard BEFORE UPDATE OF current_draft_revision_id,current_published_revision_id ON web_cms_slots
WHEN (
  NEW.current_draft_revision_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM web_cms_revisions r WHERE r.id=NEW.current_draft_revision_id AND r.slot_id=NEW.id AND r.revision_state='DRAFT'
  )
) OR (
  NEW.current_published_revision_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM web_cms_revisions r WHERE r.id=NEW.current_published_revision_id AND r.slot_id=NEW.id AND r.revision_state='PUBLISHED'
  )
)
BEGIN SELECT RAISE(ABORT,'WEB_CMS_INVALID_VALUE'); END;

CREATE TRIGGER web_cms_revision_immutable_update BEFORE UPDATE ON web_cms_revisions
BEGIN SELECT RAISE(ABORT,'web_cms_revisions rows are immutable'); END;

CREATE TRIGGER web_cms_revision_immutable_delete BEFORE DELETE ON web_cms_revisions
BEGIN SELECT RAISE(ABORT,'web_cms_revisions rows are immutable'); END;

CREATE TRIGGER web_cms_receipt_immutable_update BEFORE UPDATE ON web_cms_command_receipts
BEGIN SELECT RAISE(ABORT,'web_cms_command_receipts rows are immutable'); END;

CREATE TRIGGER web_cms_receipt_immutable_delete BEFORE DELETE ON web_cms_command_receipts
BEGIN SELECT RAISE(ABORT,'web_cms_command_receipts rows are immutable'); END;

CREATE TRIGGER web_cms_media_public_reference_guard
BEFORE UPDATE OF provider,bucket,object_key,mime_type,byte_size,width,height,checksum_sha256,status,delivery_class ON media_assets
WHEN (
  EXISTS(SELECT 1 FROM web_cms_slots WHERE fallback_media_asset_id=OLD.id)
  OR EXISTS(SELECT 1 FROM web_cms_revisions WHERE media_asset_id=OLD.id AND revision_state='PUBLISHED')
) AND (
  NEW.provider IS NOT OLD.provider OR NEW.bucket IS NOT OLD.bucket OR NEW.object_key IS NOT OLD.object_key
  OR NEW.mime_type IS NOT OLD.mime_type OR NEW.byte_size IS NOT OLD.byte_size OR NEW.width IS NOT OLD.width
  OR NEW.height IS NOT OLD.height OR NEW.checksum_sha256 IS NOT OLD.checksum_sha256
  OR NEW.status IS NOT OLD.status OR NEW.delivery_class IS NOT OLD.delivery_class
)
BEGIN SELECT RAISE(ABORT,'WEB_CMS_MEDIA_INVALID'); END;
