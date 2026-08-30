-- Pinoria Companion materialization + generic ritual Activity. Keep LF line endings.
PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

-- Rebuild Activity Definition so the generic registry can admit COMPANION_RITUAL.
ALTER TABLE pinoria_activity_lifecycle_events RENAME TO pinoria_activity_lifecycle_events_0052;
ALTER TABLE pinoria_activity_definitions RENAME TO pinoria_activity_definitions_0052;

CREATE TABLE pinoria_activity_definitions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  activity_key TEXT NOT NULL UNIQUE CHECK(length(trim(activity_key)) BETWEEN 1 AND 120 AND activity_key=lower(activity_key)),
  handler_key TEXT NOT NULL CHECK(handler_key IN ('WISH_DRAW','EGG_HATCH','COMPANION_RITUAL')),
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
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(starts_at<ends_at)
);
INSERT INTO pinoria_activity_definitions SELECT * FROM pinoria_activity_definitions_0052;

CREATE TABLE pinoria_activity_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  activity_id TEXT NOT NULL REFERENCES pinoria_activity_definitions(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('EDIT','SCHEDULE','ACTIVATE','RETIRE')),
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  definition_hash TEXT CHECK((action='EDIT' AND definition_hash IS NULL) OR (action<>'EDIT' AND length(definition_hash)=64)),
  created_at TEXT NOT NULL
);
INSERT INTO pinoria_activity_lifecycle_events SELECT * FROM pinoria_activity_lifecycle_events_0052;
DROP TABLE pinoria_activity_lifecycle_events_0052;
DROP TABLE pinoria_activity_definitions_0052;

CREATE INDEX idx_pinoria_activity_runtime ON pinoria_activity_definitions(status,center_id,starts_at,ends_at,handler_key);
CREATE INDEX idx_pinoria_activity_lifecycle ON pinoria_activity_lifecycle_events(activity_id,created_at,id);

CREATE TRIGGER pinoria_activity_publish_snapshot_required
BEFORE UPDATE ON pinoria_activity_definitions
WHEN NEW.status IN ('SCHEDULED','ACTIVE','RETIRED') AND (NEW.definition_snapshot_json IS NULL OR NEW.definition_hash IS NULL)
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
  AND NEW.presentation_profile_key=OLD.presentation_profile_key
  AND NEW.config_json=OLD.config_json AND NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at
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
CREATE TRIGGER pinoria_activity_retired_guard BEFORE UPDATE ON pinoria_activity_definitions WHEN OLD.status='RETIRED'
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_RETIRED_IMMUTABLE'); END;
CREATE TRIGGER pinoria_activity_delete_guard BEFORE DELETE ON pinoria_activity_definitions WHEN OLD.status<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_PUBLISHED_DELETE_FORBIDDEN'); END;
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
CREATE TRIGGER pinoria_activity_lifecycle_update_guard BEFORE UPDATE ON pinoria_activity_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_LIFECYCLE_IMMUTABLE'); END;
CREATE TRIGGER pinoria_activity_lifecycle_delete_guard BEFORE DELETE ON pinoria_activity_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_LIFECYCLE_IMMUTABLE'); END;

-- One authoritative progression state per Companion instance. Readiness is persisted and survives TV reconnect/replay.
CREATE TABLE pinoria_companion_progression (
  companion_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
  materialization_level INTEGER NOT NULL DEFAULT 1 CHECK(materialization_level>=1),
  state TEXT NOT NULL DEFAULT 'GROWING' CHECK(state IN ('GROWING','READY_FOR_RITUAL')),
  stage_feed_count INTEGER NOT NULL DEFAULT 0 CHECK(stage_feed_count>=0),
  readiness_rule_key TEXT,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(
    (state='GROWING' AND readiness_rule_key IS NULL)
    OR (state='READY_FOR_RITUAL' AND materialization_level=1 AND stage_feed_count>=2 AND readiness_rule_key='FEED_2')
    OR (state='READY_FOR_RITUAL' AND materialization_level=2 AND stage_feed_count>=5 AND readiness_rule_key='FEED_5_AND_WATER_SIGIL')
  )
);
INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,updated_at,version)
SELECT id,1,'GROWING',0,NULL,acquired_at,1 FROM pinoria_companions;
CREATE INDEX idx_pinoria_companion_progression_ready ON pinoria_companion_progression(state,materialization_level,companion_id);

-- Rebuild the unified TV queue so ritual presentations join the same FIFO instead of creating a TV-specific path.
DROP TRIGGER pinoria_wish_mirror_tv_presentation;
ALTER TABLE pinoria_tv_presentation_events RENAME TO pinoria_tv_presentation_events_0052;
CREATE TABLE pinoria_tv_presentation_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  event_kind TEXT NOT NULL CHECK(event_kind IN ('WISH_REVEAL','EGG_HATCH','COMPANION_RITUAL')),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  completed_at TEXT
);
INSERT INTO pinoria_tv_presentation_events(sequence,id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at,completed_at)
SELECT sequence,id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at,completed_at
FROM pinoria_tv_presentation_events_0052;
DROP TABLE pinoria_tv_presentation_events_0052;
CREATE INDEX idx_pinoria_tv_presentation_queue ON pinoria_tv_presentation_events(center_id,claimed_at,completed_at,sequence);
CREATE UNIQUE INDEX idx_pinoria_tv_one_active_center ON pinoria_tv_presentation_events(center_id) WHERE claimed_at IS NOT NULL AND completed_at IS NULL;
CREATE TRIGGER pinoria_wish_mirror_tv_presentation
AFTER INSERT ON pinoria_wish_outbox_events
WHEN NEW.event_type='WISH_REVEAL_READY' AND NEW.center_id IS NOT NULL AND NEW.student_profile_id IS NOT NULL AND NEW.visit_id IS NOT NULL
BEGIN
  INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at)
  VALUES(NEW.id,NEW.center_id,NEW.student_profile_id,NEW.visit_id,'WISH_REVEAL',json_object('kind','WISH_REVEAL','projection',json(NEW.payload_json)),NEW.created_at);
END;
CREATE TRIGGER pinoria_tv_presentation_update_guard
BEFORE UPDATE ON pinoria_tv_presentation_events
WHEN NOT (
  NEW.sequence=OLD.sequence AND NEW.id=OLD.id AND NEW.center_id=OLD.center_id
  AND NEW.student_profile_id=OLD.student_profile_id AND NEW.visit_id=OLD.visit_id
  AND NEW.event_kind=OLD.event_kind AND NEW.payload_json=OLD.payload_json AND NEW.created_at=OLD.created_at
  AND (
    (OLD.claimed_at IS NULL AND NEW.claimed_at IS NOT NULL AND OLD.completed_at IS NULL AND NEW.completed_at IS NULL)
    OR (OLD.claimed_at IS NOT NULL AND NEW.claimed_at=OLD.claimed_at AND OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL)
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_PRESENTATION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_tv_presentation_delete_guard BEFORE DELETE ON pinoria_tv_presentation_events
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_PRESENTATION_IMMUTABLE'); END;

-- Immutable materialization history. The progression row is the current authority; this table is its audit-friendly history.
CREATE TABLE pinoria_companion_materialization_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  companion_id TEXT NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  from_level INTEGER NOT NULL CHECK(from_level>=1),
  to_level INTEGER NOT NULL CHECK(to_level=from_level+1),
  readiness_rule_key TEXT NOT NULL CHECK(readiness_rule_key IN ('FEED_2','FEED_5_AND_WATER_SIGIL')),
  presentation_id TEXT NOT NULL UNIQUE REFERENCES pinoria_tv_presentation_events(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(companion_id,from_level,to_level)
);
CREATE INDEX idx_pinoria_companion_materialization_history ON pinoria_companion_materialization_events(companion_id,created_at,id);
CREATE TRIGGER pinoria_companion_materialization_update_guard BEFORE UPDATE ON pinoria_companion_materialization_events
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_MATERIALIZATION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_companion_materialization_delete_guard BEFORE DELETE ON pinoria_companion_materialization_events
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_MATERIALIZATION_IMMUTABLE'); END;
