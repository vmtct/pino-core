-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

ALTER TABLE pinoria_wish_banners ADD COLUMN display_name TEXT;
ALTER TABLE pinoria_wish_banners ADD COLUMN story_hook TEXT;
ALTER TABLE pinoria_wish_banners ADD COLUMN hero_asset_key TEXT;
ALTER TABLE pinoria_wish_banners ADD COLUMN region_key TEXT;

CREATE INDEX idx_pinoria_wish_draws_student_history
  ON pinoria_wish_draws(student_profile_id,created_at DESC,id DESC);

CREATE TRIGGER pinoria_wish_banner_presentation_insert
BEFORE INSERT ON pinoria_wish_banners
WHEN NEW.status IN ('SCHEDULED','ACTIVE') AND (
  NEW.display_name IS NULL OR length(trim(NEW.display_name)) NOT BETWEEN 1 AND 160
  OR NEW.story_hook IS NULL OR length(trim(NEW.story_hook)) NOT BETWEEN 1 AND 500
  OR NEW.hero_asset_key IS NULL OR length(trim(NEW.hero_asset_key)) NOT BETWEEN 1 AND 220
  OR NEW.region_key IS NULL OR length(trim(NEW.region_key)) NOT BETWEEN 1 AND 100
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_PRESENTATION_REQUIRED'); END;
CREATE TRIGGER pinoria_wish_banner_presentation_update
BEFORE UPDATE ON pinoria_wish_banners
WHEN NEW.status IN ('SCHEDULED','ACTIVE') AND (
  NEW.display_name IS NULL OR length(trim(NEW.display_name)) NOT BETWEEN 1 AND 160
  OR NEW.story_hook IS NULL OR length(trim(NEW.story_hook)) NOT BETWEEN 1 AND 500
  OR NEW.hero_asset_key IS NULL OR length(trim(NEW.hero_asset_key)) NOT BETWEEN 1 AND 220
  OR NEW.region_key IS NULL OR length(trim(NEW.region_key)) NOT BETWEEN 1 AND 100
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_PRESENTATION_REQUIRED'); END;

DROP TRIGGER pinoria_wish_banner_active_guard;
CREATE TRIGGER pinoria_wish_banner_active_guard BEFORE UPDATE ON pinoria_wish_banners
WHEN OLD.status='ACTIVE' AND NOT (
  NEW.status='RETIRED' AND NEW.id=OLD.id AND NEW.banner_key=OLD.banner_key
  AND NEW.family_key=OLD.family_key AND NEW.bearer_id=OLD.bearer_id
  AND NEW.signature_set_id=OLD.signature_set_id AND NEW.rules_version=OLD.rules_version
  AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.display_name=OLD.display_name AND NEW.story_hook=OLD.story_hook
  AND NEW.hero_asset_key=OLD.hero_asset_key AND NEW.region_key=OLD.region_key
  AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_ACTIVE_BANNER_IMMUTABLE'); END;
