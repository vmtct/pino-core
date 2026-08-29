-- Pinoria Companion Hatch + unified TV presentation queue. Keep LF line endings.
PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

-- Rebuild Activity Definition so the generic registry can admit EGG_HATCH.
ALTER TABLE pinoria_activity_lifecycle_events RENAME TO pinoria_activity_lifecycle_events_0051;
ALTER TABLE pinoria_activity_definitions RENAME TO pinoria_activity_definitions_0051;

CREATE TABLE pinoria_activity_definitions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  activity_key TEXT NOT NULL UNIQUE CHECK(length(trim(activity_key)) BETWEEN 1 AND 120 AND activity_key=lower(activity_key)),
  handler_key TEXT NOT NULL CHECK(handler_key IN ('WISH_DRAW','EGG_HATCH')),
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
INSERT INTO pinoria_activity_definitions
SELECT * FROM pinoria_activity_definitions_0051;

CREATE TABLE pinoria_activity_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  activity_id TEXT NOT NULL REFERENCES pinoria_activity_definitions(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('EDIT','SCHEDULE','ACTIVATE','RETIRE')),
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  definition_hash TEXT CHECK((action='EDIT' AND definition_hash IS NULL) OR (action<>'EDIT' AND length(definition_hash)=64)),
  created_at TEXT NOT NULL
);
INSERT INTO pinoria_activity_lifecycle_events
SELECT * FROM pinoria_activity_lifecycle_events_0051;

DROP TABLE pinoria_activity_lifecycle_events_0051;
DROP TABLE pinoria_activity_definitions_0051;

CREATE INDEX idx_pinoria_activity_runtime
  ON pinoria_activity_definitions(status,center_id,starts_at,ends_at,handler_key);
CREATE INDEX idx_pinoria_activity_lifecycle
  ON pinoria_activity_lifecycle_events(activity_id,created_at,id);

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

CREATE TRIGGER pinoria_activity_retired_guard
BEFORE UPDATE ON pinoria_activity_definitions WHEN OLD.status='RETIRED'
BEGIN SELECT RAISE(ABORT,'PINORIA_ACTIVITY_RETIRED_IMMUTABLE'); END;
CREATE TRIGGER pinoria_activity_delete_guard
BEFORE DELETE ON pinoria_activity_definitions WHEN OLD.status<>'DRAFT'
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
-- Companion species catalog and learner-owned Egg/Companion state.
CREATE TABLE pinoria_companion_species (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  species_key TEXT NOT NULL UNIQUE CHECK(length(trim(species_key)) BETWEEN 1 AND 120 AND species_key=lower(species_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 160),
  egg_asset_key TEXT NOT NULL CHECK(length(trim(egg_asset_key)) BETWEEN 1 AND 240),
  companion_asset_key TEXT NOT NULL CHECK(length(trim(companion_asset_key)) BETWEEN 1 AND 240),
  sigil_asset_key TEXT CHECK(sigil_asset_key IS NULL OR length(trim(sigil_asset_key)) BETWEEN 1 AND 240),
  presentation_profile_key TEXT NOT NULL CHECK(length(trim(presentation_profile_key)) BETWEEN 1 AND 120),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE INDEX idx_pinoria_companion_species_status ON pinoria_companion_species(status,species_key);
CREATE TRIGGER pinoria_companion_species_active_guard BEFORE UPDATE ON pinoria_companion_species
WHEN OLD.status='ACTIVE' AND NOT (
  NEW.status='ARCHIVED' AND NEW.version=OLD.version+1 AND NEW.species_key=OLD.species_key
  AND NEW.display_name=OLD.display_name AND NEW.egg_asset_key=OLD.egg_asset_key
  AND NEW.companion_asset_key=OLD.companion_asset_key AND COALESCE(NEW.sigil_asset_key,'')=COALESCE(OLD.sigil_asset_key,'')
  AND NEW.presentation_profile_key=OLD.presentation_profile_key AND NEW.metadata_json=OLD.metadata_json
  AND NEW.created_at=OLD.created_at
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_SPECIES_ACTIVE_IMMUTABLE'); END;
CREATE TRIGGER pinoria_companion_species_archived_guard BEFORE UPDATE ON pinoria_companion_species WHEN OLD.status='ARCHIVED'
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_SPECIES_ARCHIVED_IMMUTABLE'); END;
CREATE TABLE pinoria_companion_eggs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  species_id TEXT NOT NULL REFERENCES pinoria_companion_species(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('INCUBATING','READY','HATCHED')),
  granted_at TEXT NOT NULL,
  ready_at TEXT NOT NULL,
  hatched_at TEXT,
  hatch_visit_id TEXT REFERENCES student_visits(id) ON DELETE RESTRICT,
  source_key TEXT NOT NULL CHECK(length(trim(source_key)) BETWEEN 1 AND 120),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((status='HATCHED' AND hatched_at IS NOT NULL AND hatch_visit_id IS NOT NULL) OR (status<>'HATCHED' AND hatched_at IS NULL AND hatch_visit_id IS NULL))
);
CREATE INDEX idx_pinoria_companion_eggs_ready ON pinoria_companion_eggs(student_profile_id,status,ready_at,id);
CREATE UNIQUE INDEX idx_pinoria_companion_one_open_egg_species
  ON pinoria_companion_eggs(student_profile_id,species_id) WHERE status<>'HATCHED';

CREATE TABLE pinoria_companions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  species_id TEXT NOT NULL REFERENCES pinoria_companion_species(id) ON DELETE RESTRICT,
  hatched_from_egg_id TEXT NOT NULL UNIQUE REFERENCES pinoria_companion_eggs(id) ON DELETE RESTRICT,
  acquired_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','RETIRED')),
  UNIQUE(student_profile_id,species_id)
);
CREATE INDEX idx_pinoria_companions_student ON pinoria_companions(student_profile_id,status,acquired_at,id);
-- Unified Pinoria TV queue. Wish rows are mirrored for backward-compatible rollout.
CREATE TABLE pinoria_tv_presentation_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  event_kind TEXT NOT NULL CHECK(event_kind IN ('WISH_REVEAL','EGG_HATCH')),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  completed_at TEXT
);
CREATE INDEX idx_pinoria_tv_presentation_queue
  ON pinoria_tv_presentation_events(center_id,claimed_at,completed_at,sequence);
CREATE UNIQUE INDEX idx_pinoria_tv_one_active_center
  ON pinoria_tv_presentation_events(center_id)
  WHERE claimed_at IS NOT NULL AND completed_at IS NULL;

INSERT INTO pinoria_tv_presentation_events(sequence,id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at,claimed_at,completed_at)
SELECT sequence,id,center_id,student_profile_id,visit_id,'WISH_REVEAL',
  json_object('kind','WISH_REVEAL','projection',json(payload_json)),created_at,published_at,completed_at
FROM pinoria_wish_outbox_events
WHERE event_type='WISH_REVEAL_READY' AND center_id IS NOT NULL AND student_profile_id IS NOT NULL AND visit_id IS NOT NULL;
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
