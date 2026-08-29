-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

ALTER TABLE pinoria_wish_banners ADD COLUMN definition_snapshot_json TEXT;
ALTER TABLE pinoria_wish_banners ADD COLUMN definition_hash TEXT;

CREATE TRIGGER pinoria_wish_banner_draft_insert_only
BEFORE INSERT ON pinoria_wish_banners
WHEN NEW.status<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_MUST_START_DRAFT'); END;

CREATE TRIGGER pinoria_wish_banner_signature_update_guard BEFORE UPDATE ON pinoria_wish_banners
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_sets s WHERE s.id=NEW.signature_set_id AND s.bearer_id=NEW.bearer_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_SIGNATURE_BEARER_MISMATCH'); END;

CREATE TRIGGER pinoria_wish_banner_snapshot_required
BEFORE UPDATE ON pinoria_wish_banners
WHEN NEW.status IN ('SCHEDULED','ACTIVE','RETIRED') AND (
  NEW.definition_snapshot_json IS NULL OR NOT json_valid(NEW.definition_snapshot_json)
  OR NEW.definition_hash IS NULL OR length(NEW.definition_hash)<>64
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_SNAPSHOT_REQUIRED'); END;
CREATE TRIGGER pinoria_wish_banner_draft_transition_guard
BEFORE UPDATE ON pinoria_wish_banners
WHEN OLD.status='DRAFT' AND NEW.status NOT IN ('DRAFT','SCHEDULED')
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_INVALID_TRANSITION'); END;

CREATE TRIGGER pinoria_wish_banner_scheduled_guard
BEFORE UPDATE ON pinoria_wish_banners
WHEN OLD.status='SCHEDULED' AND NOT (
  NEW.status IN ('ACTIVE','RETIRED') AND NEW.id=OLD.id AND NEW.banner_key=OLD.banner_key
  AND NEW.family_key=OLD.family_key AND NEW.bearer_id=OLD.bearer_id
  AND NEW.signature_set_id=OLD.signature_set_id AND NEW.rules_version=OLD.rules_version
  AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.display_name=OLD.display_name AND NEW.story_hook=OLD.story_hook
  AND NEW.hero_asset_key=OLD.hero_asset_key AND NEW.region_key=OLD.region_key
  AND NEW.definition_snapshot_json=OLD.definition_snapshot_json AND NEW.definition_hash=OLD.definition_hash
  AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_SCHEDULED_BANNER_IMMUTABLE'); END;
DROP TRIGGER pinoria_wish_banner_active_guard;
CREATE TRIGGER pinoria_wish_banner_active_guard BEFORE UPDATE ON pinoria_wish_banners
WHEN OLD.status='ACTIVE' AND NOT (
  NEW.status='RETIRED' AND NEW.id=OLD.id AND NEW.banner_key=OLD.banner_key
  AND NEW.family_key=OLD.family_key AND NEW.bearer_id=OLD.bearer_id
  AND NEW.signature_set_id=OLD.signature_set_id AND NEW.rules_version=OLD.rules_version
  AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.display_name=OLD.display_name AND NEW.story_hook=OLD.story_hook
  AND NEW.hero_asset_key=OLD.hero_asset_key AND NEW.region_key=OLD.region_key
  AND NEW.definition_snapshot_json=OLD.definition_snapshot_json AND NEW.definition_hash=OLD.definition_hash
  AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_ACTIVE_BANNER_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_banner_retired_guard
BEFORE UPDATE ON pinoria_wish_banners WHEN OLD.status='RETIRED'
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RETIRED_BANNER_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_banner_delete_guard
BEFORE DELETE ON pinoria_wish_banners WHEN OLD.status<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_PUBLISHED_BANNER_DELETE_FORBIDDEN'); END;
CREATE TRIGGER pinoria_wish_banner_overlap_guard
BEFORE UPDATE ON pinoria_wish_banners
WHEN NEW.status IN ('SCHEDULED','ACTIVE') AND EXISTS(
  SELECT 1 FROM pinoria_wish_banners other
  WHERE other.id<>NEW.id AND other.family_key=NEW.family_key
    AND other.status IN ('SCHEDULED','ACTIVE')
    AND NEW.starts_at<other.ends_at AND other.starts_at<NEW.ends_at
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_WINDOW_OVERLAP'); END;

CREATE TRIGGER pinoria_wish_pool_insert_draft_guard
BEFORE INSERT ON pinoria_wish_banner_pool_entries
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wish_banners b WHERE b.id=NEW.banner_id AND b.status='DRAFT')
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_PUBLISHED_POOL_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_pool_update_draft_guard
BEFORE UPDATE ON pinoria_wish_banner_pool_entries
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wish_banners b WHERE b.id=OLD.banner_id AND b.status='DRAFT')
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_PUBLISHED_POOL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_pool_delete_draft_guard
BEFORE DELETE ON pinoria_wish_banner_pool_entries
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wish_banners b WHERE b.id=OLD.banner_id AND b.status='DRAFT')
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_PUBLISHED_POOL_IMMUTABLE'); END;

CREATE TABLE pinoria_wish_banner_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  banner_id TEXT NOT NULL REFERENCES pinoria_wish_banners(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('EDIT','SCHEDULE','ACTIVATE','RETIRE')),
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  definition_hash TEXT CHECK((action='EDIT' AND definition_hash IS NULL) OR (action<>'EDIT' AND length(definition_hash)=64)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_pinoria_wish_banner_lifecycle ON pinoria_wish_banner_lifecycle_events(banner_id,created_at,id);

CREATE TRIGGER pinoria_wish_banner_lifecycle_state_guard
BEFORE INSERT ON pinoria_wish_banner_lifecycle_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_wish_banners b WHERE b.id=NEW.banner_id AND b.version=NEW.expected_version AND (
    (NEW.action='EDIT' AND b.status='DRAFT') OR
    (NEW.action='SCHEDULE' AND b.status='DRAFT') OR
    (NEW.action='ACTIVATE' AND b.status='SCHEDULED' AND b.definition_hash=NEW.definition_hash) OR
    (NEW.action='RETIRE' AND b.status IN ('SCHEDULED','ACTIVE') AND b.definition_hash=NEW.definition_hash)
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_STALE_OR_INVALID_STATE'); END;
CREATE TRIGGER pinoria_wish_banner_lifecycle_update_guard
BEFORE UPDATE ON pinoria_wish_banner_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_LIFECYCLE_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_banner_lifecycle_delete_guard
BEFORE DELETE ON pinoria_wish_banner_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_LIFECYCLE_IMMUTABLE'); END;
