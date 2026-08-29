-- Generic Pinoria Activity registry/runtime. Keep LF line endings.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_activity_definitions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  activity_key TEXT NOT NULL UNIQUE CHECK(length(trim(activity_key)) BETWEEN 1 AND 120 AND activity_key=lower(activity_key)),
  handler_key TEXT NOT NULL CHECK(handler_key IN ('WISH_DRAW')),
  staff_name TEXT NOT NULL CHECK(length(trim(staff_name)) BETWEEN 1 AND 160),
  learner_name TEXT NOT NULL CHECK(length(trim(learner_name)) BETWEEN 1 AND 160),
  icon_asset_key TEXT CHECK(icon_asset_key IS NULL OR length(trim(icon_asset_key)) BETWEEN 1 AND 240),
  center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  presentation_profile_key TEXT NOT NULL CHECK(length(trim(presentation_profile_key)) BETWEEN 1 AND 120),
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','SCHEDULED','ACTIVE','RETIRED')),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  definition_snapshot_json TEXT CHECK(definition_snapshot_json IS NULL OR json_valid(definition_snapshot_json)),
  definition_hash TEXT CHECK(definition_hash IS NULL OR length(definition_hash)=64),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(starts_at<ends_at)
);
CREATE INDEX idx_pinoria_activity_runtime
  ON pinoria_activity_definitions(status,center_id,starts_at,ends_at,handler_key);

CREATE TRIGGER pinoria_activity_publish_snapshot_required
BEFORE UPDATE ON pinoria_activity_definitions
WHEN NEW.status IN ('SCHEDULED','ACTIVE','RETIRED') AND (
  NEW.definition_snapshot_json IS NULL OR NEW.definition_hash IS NULL
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_SNAPSHOT_REQUIRED'); END;

CREATE TRIGGER pinoria_activity_draft_transition_guard
BEFORE UPDATE ON pinoria_activity_definitions
WHEN OLD.status='DRAFT' AND NEW.status NOT IN ('DRAFT','SCHEDULED')
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_INVALID_TRANSITION'); END;

CREATE TRIGGER pinoria_activity_scheduled_guard
BEFORE UPDATE ON pinoria_activity_definitions
WHEN OLD.status='SCHEDULED' AND NOT (
  NEW.status IN ('ACTIVE','RETIRED') AND NEW.version=OLD.version+1
  AND NEW.activity_key=OLD.activity_key AND NEW.handler_key=OLD.handler_key
  AND NEW.staff_name=OLD.staff_name AND NEW.learner_name=OLD.learner_name
  AND COALESCE(NEW.icon_asset_key,'')=COALESCE(OLD.icon_asset_key,'')
  AND COALESCE(NEW.center_id,'')=COALESCE(OLD.center_id,'')
  AND NEW.presentation_profile_key=OLD.presentation_profile_key  AND NEW.config_json=OLD.config_json AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.definition_snapshot_json=OLD.definition_snapshot_json
  AND NEW.definition_hash=OLD.definition_hash AND NEW.created_at=OLD.created_at
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_SCHEDULED_IMMUTABLE'); END;

CREATE TRIGGER pinoria_activity_active_guard
BEFORE UPDATE ON pinoria_activity_definitions
WHEN OLD.status='ACTIVE' AND NOT (
  NEW.status='RETIRED' AND NEW.version=OLD.version+1
  AND NEW.activity_key=OLD.activity_key AND NEW.handler_key=OLD.handler_key
  AND NEW.staff_name=OLD.staff_name AND NEW.learner_name=OLD.learner_name
  AND COALESCE(NEW.icon_asset_key,'')=COALESCE(OLD.icon_asset_key,'')
  AND COALESCE(NEW.center_id,'')=COALESCE(OLD.center_id,'')
  AND NEW.presentation_profile_key=OLD.presentation_profile_key
  AND NEW.config_json=OLD.config_json AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
  AND NEW.definition_snapshot_json=OLD.definition_snapshot_json
  AND NEW.definition_hash=OLD.definition_hash AND NEW.created_at=OLD.created_at
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_ACTIVE_IMMUTABLE'); END;

CREATE TRIGGER pinoria_activity_retired_guard
BEFORE UPDATE ON pinoria_activity_definitions WHEN OLD.status='RETIRED'
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_RETIRED_IMMUTABLE'); END;

CREATE TRIGGER pinoria_activity_delete_guard
BEFORE DELETE ON pinoria_activity_definitions WHEN OLD.status<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_PUBLISHED_DELETE_FORBIDDEN'); END;
CREATE TABLE pinoria_activity_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  activity_id TEXT NOT NULL REFERENCES pinoria_activity_definitions(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('EDIT','SCHEDULE','ACTIVATE','RETIRE')),
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  definition_hash TEXT CHECK((action='EDIT' AND definition_hash IS NULL) OR (action<>'EDIT' AND length(definition_hash)=64)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_pinoria_activity_lifecycle ON pinoria_activity_lifecycle_events(activity_id,created_at,id);

CREATE TRIGGER pinoria_activity_lifecycle_state_guard
BEFORE INSERT ON pinoria_activity_lifecycle_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_activity_definitions a WHERE a.id=NEW.activity_id AND a.version=NEW.expected_version AND (
    (NEW.action='EDIT' AND a.status='DRAFT') OR
    (NEW.action='SCHEDULE' AND a.status='DRAFT') OR
    (NEW.action='ACTIVATE' AND a.status='SCHEDULED' AND a.definition_hash=NEW.definition_hash) OR
    (NEW.action='RETIRE' AND a.status IN ('SCHEDULED','ACTIVE') AND a.definition_hash=NEW.definition_hash)
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_STALE_OR_INVALID_STATE'); END;
CREATE TRIGGER pinoria_activity_lifecycle_update_guard
BEFORE UPDATE ON pinoria_activity_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_LIFECYCLE_IMMUTABLE'); END;

CREATE TRIGGER pinoria_activity_lifecycle_delete_guard
BEFORE DELETE ON pinoria_activity_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_LIFECYCLE_IMMUTABLE'); END;
