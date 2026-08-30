-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_wish_release_phases (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  phase_key TEXT NOT NULL UNIQUE CHECK(length(trim(phase_key)) BETWEEN 1 AND 100 AND phase_key=lower(phase_key)),
  family_key TEXT NOT NULL CHECK(length(trim(family_key)) BETWEEN 1 AND 80),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','RETIRED')),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL CHECK(ends_at>starts_at),
  rules_version TEXT NOT NULL CHECK(length(trim(rules_version)) BETWEEN 1 AND 80),
  rules_hash TEXT NOT NULL CHECK(length(rules_hash)=64 AND lower(rules_hash)=rules_hash),
  max_featured_slots INTEGER NOT NULL DEFAULT 2 CHECK(max_featured_slots BETWEEN 1 AND 2),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT,
  retired_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(
    (status='DRAFT' AND published_at IS NULL AND retired_at IS NULL)
    OR (status='PUBLISHED' AND published_at IS NOT NULL AND retired_at IS NULL)
    OR (status='RETIRED' AND published_at IS NOT NULL AND retired_at IS NOT NULL)
  )
);
CREATE INDEX idx_pinoria_wish_release_phases_family_window
  ON pinoria_wish_release_phases(family_key,status,starts_at,ends_at);

CREATE TABLE pinoria_wish_release_phase_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  phase_id TEXT NOT NULL REFERENCES pinoria_wish_release_phases(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('EDIT','PUBLISH','RETIRE')),
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_pinoria_wish_release_phase_lifecycle
  ON pinoria_wish_release_phase_lifecycle_events(phase_id,created_at,id);

CREATE TRIGGER pinoria_wish_release_phase_no_delete
BEFORE DELETE ON pinoria_wish_release_phases
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RELEASE_PHASE_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_release_phase_published_guard
BEFORE UPDATE ON pinoria_wish_release_phases
WHEN OLD.status='RETIRED' OR (OLD.status='PUBLISHED' AND NOT (
  NEW.status='RETIRED'
  AND NEW.id=OLD.id AND NEW.phase_key=OLD.phase_key AND NEW.family_key=OLD.family_key
  AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.rules_version=OLD.rules_version AND NEW.rules_hash=OLD.rules_hash
  AND NEW.max_featured_slots=OLD.max_featured_slots
  AND NEW.created_at=OLD.created_at AND NEW.published_at=OLD.published_at
  AND NEW.retired_at IS NOT NULL AND NEW.version=OLD.version+1
))
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RELEASE_PHASE_IMMUTABLE'); END;

CREATE TRIGGER pinoria_wish_release_phase_rule_guard
BEFORE UPDATE ON pinoria_wish_release_phases
WHEN NEW.status='PUBLISHED' AND NOT EXISTS(
  SELECT 1 FROM pinoria_wish_rule_versions r
  WHERE r.rules_key=NEW.rules_version AND r.status='PUBLISHED' AND r.definition_hash=NEW.rules_hash
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RELEASE_PHASE_RULE_MISMATCH'); END;

CREATE TRIGGER pinoria_wish_release_phase_overlap_guard
BEFORE UPDATE ON pinoria_wish_release_phases
WHEN NEW.status='PUBLISHED' AND EXISTS(
  SELECT 1 FROM pinoria_wish_release_phases other
  WHERE other.id<>NEW.id AND other.family_key=NEW.family_key AND other.status='PUBLISHED'
    AND NEW.starts_at<other.ends_at AND other.starts_at<NEW.ends_at
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RELEASE_PHASE_WINDOW_OVERLAP'); END;

CREATE TRIGGER pinoria_wish_release_phase_lifecycle_state_guard
BEFORE INSERT ON pinoria_wish_release_phase_lifecycle_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_wish_release_phases p
  WHERE p.id=NEW.phase_id AND p.version=NEW.expected_version AND (
    (NEW.action='EDIT' AND p.status='DRAFT')
    OR (NEW.action='PUBLISH' AND p.status='DRAFT')
    OR (NEW.action='RETIRE' AND p.status='PUBLISHED')
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RELEASE_PHASE_STALE_OR_INVALID_STATE'); END;

CREATE TRIGGER pinoria_wish_release_phase_lifecycle_update_guard
BEFORE UPDATE ON pinoria_wish_release_phase_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RELEASE_PHASE_LIFECYCLE_IMMUTABLE'); END;
CREATE TRIGGER pinoria_wish_release_phase_lifecycle_delete_guard
BEFORE DELETE ON pinoria_wish_release_phase_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_RELEASE_PHASE_LIFECYCLE_IMMUTABLE'); END;

ALTER TABLE pinoria_wish_banners
  ADD COLUMN release_phase_id TEXT REFERENCES pinoria_wish_release_phases(id) ON DELETE RESTRICT;
ALTER TABLE pinoria_wish_banners
  ADD COLUMN featured_slot INTEGER CHECK(featured_slot IS NULL OR featured_slot BETWEEN 1 AND 2);
ALTER TABLE pinoria_wish_banners
  ADD COLUMN release_role TEXT CHECK(release_role IS NULL OR release_role IN ('NEW','RERUN','SEASONAL'));

DROP TRIGGER pinoria_wish_banner_overlap_guard;

CREATE TRIGGER pinoria_wish_banner_phase_guard
BEFORE UPDATE ON pinoria_wish_banners
WHEN NEW.status IN ('SCHEDULED','ACTIVE') AND NEW.release_phase_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM pinoria_wish_release_phases p
  JOIN pinoria_wish_rule_versions r ON r.rules_key=p.rules_version
  WHERE p.id=NEW.release_phase_id AND p.status='PUBLISHED'
    AND p.family_key=NEW.family_key
    AND p.starts_at=NEW.starts_at AND p.ends_at=NEW.ends_at
    AND p.rules_version=NEW.rules_version
    AND r.status='PUBLISHED' AND r.definition_hash=p.rules_hash
    AND NEW.featured_slot BETWEEN 1 AND p.max_featured_slots
    AND NEW.release_role IN ('NEW','RERUN','SEASONAL')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_PHASE_MISMATCH'); END;

CREATE TRIGGER pinoria_wish_banner_phase_slot_guard
BEFORE UPDATE ON pinoria_wish_banners
WHEN NEW.status IN ('SCHEDULED','ACTIVE') AND NEW.release_phase_id IS NOT NULL AND EXISTS(
  SELECT 1 FROM pinoria_wish_banners other
  WHERE other.id<>NEW.id AND other.release_phase_id=NEW.release_phase_id
    AND other.featured_slot=NEW.featured_slot
    AND other.status IN ('SCHEDULED','ACTIVE')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_PHASE_SLOT_OCCUPIED'); END;

CREATE TRIGGER pinoria_wish_banner_overlap_guard
BEFORE UPDATE ON pinoria_wish_banners
WHEN NEW.status IN ('SCHEDULED','ACTIVE') AND EXISTS(
  SELECT 1 FROM pinoria_wish_banners other
  WHERE other.id<>NEW.id AND other.family_key=NEW.family_key
    AND other.status IN ('SCHEDULED','ACTIVE')
    AND NEW.starts_at<other.ends_at AND other.starts_at<NEW.ends_at
    AND (
      NEW.release_phase_id IS NULL
      OR other.release_phase_id IS NULL
      OR other.release_phase_id<>NEW.release_phase_id
    )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_BANNER_WINDOW_OVERLAP'); END;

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
  AND NEW.release_phase_id IS OLD.release_phase_id
  AND NEW.featured_slot IS OLD.featured_slot
  AND NEW.release_role IS OLD.release_role
  AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_SCHEDULED_BANNER_IMMUTABLE'); END;

DROP TRIGGER pinoria_wish_banner_active_guard;
CREATE TRIGGER pinoria_wish_banner_active_guard
BEFORE UPDATE ON pinoria_wish_banners
WHEN OLD.status='ACTIVE' AND NOT (
  NEW.status='RETIRED' AND NEW.id=OLD.id AND NEW.banner_key=OLD.banner_key
  AND NEW.family_key=OLD.family_key AND NEW.bearer_id=OLD.bearer_id
  AND NEW.signature_set_id=OLD.signature_set_id AND NEW.rules_version=OLD.rules_version
  AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.display_name=OLD.display_name AND NEW.story_hook=OLD.story_hook
  AND NEW.hero_asset_key=OLD.hero_asset_key AND NEW.region_key=OLD.region_key
  AND NEW.presentation_json=OLD.presentation_json
  AND NEW.definition_snapshot_json=OLD.definition_snapshot_json AND NEW.definition_hash=OLD.definition_hash
  AND NEW.release_phase_id IS OLD.release_phase_id
  AND NEW.featured_slot IS OLD.featured_slot
  AND NEW.release_role IS OLD.release_role
  AND NEW.created_at=OLD.created_at AND NEW.version=OLD.version+1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_ACTIVE_BANNER_IMMUTABLE'); END;
