-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

ALTER TABLE pinoria_wish_bearers ADD COLUMN lore_text TEXT NOT NULL DEFAULT '';
ALTER TABLE pinoria_wish_bearers ADD COLUMN region_key TEXT NOT NULL DEFAULT '';
ALTER TABLE pinoria_wish_bearers ADD COLUMN hero_asset_key TEXT NOT NULL DEFAULT '';
ALTER TABLE pinoria_wish_bearers ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json));

ALTER TABLE pinoria_wearable_sets ADD COLUMN description_text TEXT NOT NULL DEFAULT '';
ALTER TABLE pinoria_wearable_sets ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json));

ALTER TABLE pinoria_wearable_variants ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json));
ALTER TABLE pinoria_wearable_variants ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version>0);

ALTER TABLE pinoria_wish_banners ADD COLUMN presentation_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(presentation_json));

DROP TRIGGER pinoria_wish_banner_scheduled_guard;
CREATE TRIGGER pinoria_wish_banner_scheduled_guard
BEFORE UPDATE ON pinoria_wish_banners
WHEN OLD.status='SCHEDULED' AND NOT (
  NEW.status IN ('ACTIVE','RETIRED') AND NEW.id=OLD.id AND NEW.banner_key=OLD.banner_key
  AND NEW.family_key=OLD.family_key AND NEW.bearer_id=OLD.bearer_id
  AND NEW.signature_set_id=OLD.signature_set_id AND NEW.rules_version=OLD.rules_version
  AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.display_name=OLD.display_name AND NEW.story_hook=OLD.story_hook
  AND NEW.hero_asset_key=OLD.hero_asset_key AND NEW.region_key=OLD.region_key
  AND NEW.presentation_json=OLD.presentation_json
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
  AND NEW.presentation_json=OLD.presentation_json
  AND NEW.definition_snapshot_json=OLD.definition_snapshot_json AND NEW.definition_hash=OLD.definition_hash
  AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_ACTIVE_BANNER_IMMUTABLE'); END;

CREATE TABLE pinoria_wish_catalog_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  subject_type TEXT NOT NULL CHECK(subject_type IN ('BEARER','SET','WEARABLE','VARIANT')),
  subject_id TEXT NOT NULL CHECK(length(subject_id)=36),
  action TEXT NOT NULL CHECK(action='EDIT'),
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_pinoria_wish_catalog_lifecycle_subject
  ON pinoria_wish_catalog_lifecycle_events(subject_type,subject_id,created_at,id);

CREATE TRIGGER pinoria_wish_catalog_lifecycle_state_guard
BEFORE INSERT ON pinoria_wish_catalog_lifecycle_events
WHEN NOT (
  (NEW.subject_type='BEARER' AND EXISTS(SELECT 1 FROM pinoria_wish_bearers x WHERE x.id=NEW.subject_id AND x.version=NEW.expected_version AND x.status<>'ARCHIVED')) OR
  (NEW.subject_type='SET' AND EXISTS(SELECT 1 FROM pinoria_wearable_sets x WHERE x.id=NEW.subject_id AND x.version=NEW.expected_version AND x.status<>'ARCHIVED')) OR
  (NEW.subject_type='WEARABLE' AND EXISTS(SELECT 1 FROM pinoria_wearable_items x WHERE x.id=NEW.subject_id AND x.version=NEW.expected_version AND x.status<>'ARCHIVED')) OR
  (NEW.subject_type='VARIANT' AND EXISTS(SELECT 1 FROM pinoria_wearable_variants x WHERE x.id=NEW.subject_id AND x.version=NEW.expected_version AND x.status<>'ARCHIVED'))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_CATALOG_STALE_OR_ARCHIVED'); END;
CREATE TRIGGER pinoria_wish_catalog_lifecycle_update_guard
BEFORE UPDATE ON pinoria_wish_catalog_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_CATALOG_LIFECYCLE_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_catalog_lifecycle_delete_guard
BEFORE DELETE ON pinoria_wish_catalog_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_CATALOG_LIFECYCLE_IMMUTABLE'); END;
