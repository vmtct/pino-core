-- PNR-COMP/F1-PROGRESSION: data-driven Companion readiness.
PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

-- Drop legacy triggers before table rebuild so SQLite cannot retarget them to *_old tables.
DROP TRIGGER IF EXISTS pinoria_competency_update_guard;
DROP TRIGGER IF EXISTS pinoria_competency_delete_guard;
DROP TRIGGER IF EXISTS pinoria_competency_evidence_guard;
DROP TRIGGER IF EXISTS pinoria_companion_feed_update_guard;
DROP TRIGGER IF EXISTS pinoria_companion_feed_delete_guard;
DROP TRIGGER IF EXISTS pinoria_companion_feed_context_guard;
DROP TRIGGER IF EXISTS pinoria_companion_feed_ledger_guard;
DROP TRIGGER IF EXISTS pinoria_companion_progress_feed_event_guard;
DROP TRIGGER IF EXISTS pinoria_companion_feed_progress_after_insert;
DROP TRIGGER IF EXISTS pinoria_companion_ready_water_sigil_guard;
DROP TRIGGER IF EXISTS pinoria_companion_materialization_update_guard;
DROP TRIGGER IF EXISTS pinoria_companion_materialization_delete_guard;

-- Generic competency credentials; existing WATER_SIGIL rows remain valid.
ALTER TABLE pinoria_competency_credentials RENAME TO pinoria_competency_credentials_f1_old;
CREATE TABLE pinoria_competency_credentials (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  credential_key TEXT NOT NULL CHECK(length(trim(credential_key)) BETWEEN 1 AND 120),
  source_classroom_diary_id TEXT NOT NULL REFERENCES classroom_diaries(id) ON DELETE RESTRICT,
  assessed_by_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  assessment_note TEXT CHECK(assessment_note IS NULL OR length(trim(assessment_note)) BETWEEN 1 AND 2000),  awarded_at TEXT NOT NULL,
  UNIQUE(student_profile_id,credential_key)
);
INSERT INTO pinoria_competency_credentials SELECT * FROM pinoria_competency_credentials_f1_old;
DROP TABLE pinoria_competency_credentials_f1_old;
CREATE INDEX idx_pinoria_competency_student ON pinoria_competency_credentials(student_profile_id,credential_key,awarded_at,id);
CREATE TRIGGER pinoria_competency_update_guard BEFORE UPDATE ON pinoria_competency_credentials BEGIN SELECT RAISE(ABORT,'PINORIA_COMPETENCY_CREDENTIAL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_competency_delete_guard BEFORE DELETE ON pinoria_competency_credentials BEGIN SELECT RAISE(ABORT,'PINORIA_COMPETENCY_CREDENTIAL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_competency_evidence_guard BEFORE INSERT ON pinoria_competency_credentials
WHEN NOT EXISTS(
  SELECT 1 FROM classroom_diaries d
  JOIN session_participations p ON p.id=d.session_participation_id
  JOIN attendance_records a ON a.session_participation_id=p.id
  WHERE d.id=NEW.source_classroom_diary_id AND d.record_state='ACTIVE'
    AND p.student_profile_id=NEW.student_profile_id AND a.status='PRESENT'
) OR NOT EXISTS(
  SELECT 1 FROM workforce_staff_members s WHERE s.id=NEW.assessed_by_staff_id AND s.status='active'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_READINESS_EVIDENCE_INVALID'); END;

-- Feed evidence may belong to any materialization stage.
ALTER TABLE pinoria_companion_feed_events RENAME TO pinoria_companion_feed_events_f1_old;
CREATE TABLE pinoria_companion_feed_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  companion_id TEXT NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,  materialization_level INTEGER NOT NULL CHECK(materialization_level>=1),
  stage_feed_number INTEGER NOT NULL CHECK(stage_feed_number>=1),
  resource_ledger_id TEXT NOT NULL UNIQUE REFERENCES pinoria_resource_ledger(id) ON DELETE RESTRICT,
  fed_at TEXT NOT NULL,
  UNIQUE(companion_id,materialization_level,stage_feed_number)
);
INSERT INTO pinoria_companion_feed_events SELECT * FROM pinoria_companion_feed_events_f1_old;
DROP TABLE pinoria_companion_feed_events_f1_old;
CREATE INDEX idx_pinoria_companion_feed_history ON pinoria_companion_feed_events(companion_id,materialization_level,stage_feed_number);
CREATE TRIGGER pinoria_companion_feed_update_guard BEFORE UPDATE ON pinoria_companion_feed_events BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_IMMUTABLE'); END;
CREATE TRIGGER pinoria_companion_feed_delete_guard BEFORE DELETE ON pinoria_companion_feed_events BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_IMMUTABLE'); END;

CREATE TRIGGER pinoria_companion_feed_ledger_guard BEFORE INSERT ON pinoria_companion_feed_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_resource_ledger l WHERE l.id=NEW.resource_ledger_id AND l.student_profile_id=NEW.student_profile_id
    AND l.resource_type='FRUIT' AND l.reason='COMPANION_FEED' AND l.delta=-1 AND l.reference_type='COMPANION_FEED_EVENT' AND l.reference_id=NEW.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_LEDGER_MISMATCH'); END;
-- Progression stores the exact effective rule snapshot used to become READY.
ALTER TABLE pinoria_companion_progression RENAME TO pinoria_companion_progression_f1_old;
CREATE TABLE pinoria_companion_progression (
  companion_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
  materialization_level INTEGER NOT NULL DEFAULT 1 CHECK(materialization_level>=1),
  state TEXT NOT NULL DEFAULT 'GROWING' CHECK(state IN ('GROWING','READY_FOR_RITUAL')),
  stage_feed_count INTEGER NOT NULL DEFAULT 0 CHECK(stage_feed_count>=0),
  readiness_rule_key TEXT,
  readiness_rule_snapshot_json TEXT CHECK(readiness_rule_snapshot_json IS NULL OR json_valid(readiness_rule_snapshot_json)),
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((state='GROWING' AND readiness_rule_key IS NULL AND readiness_rule_snapshot_json IS NULL)
    OR (state='READY_FOR_RITUAL' AND readiness_rule_key IS NOT NULL AND readiness_rule_snapshot_json IS NOT NULL))
);
INSERT INTO pinoria_companion_progression(companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,readiness_rule_snapshot_json,updated_at,version)
SELECT companion_id,materialization_level,state,stage_feed_count,readiness_rule_key,
  CASE readiness_rule_key
    WHEN 'FEED_2' THEN json_object('schemaVersion',1,'fromLevel',1,'toLevel',2,'requirements',json_array(json_object('kind','FEED_FRUIT','amount',2)))
    WHEN 'FEED_5_AND_WATER_SIGIL' THEN json_object('schemaVersion',1,'fromLevel',2,'toLevel',3,'requirements',json_array(json_object('kind','FEED_FRUIT','amount',5),json_object('kind','CREDENTIAL','credentialKey','WATER_SIGIL')))
    ELSE NULL END,
  updated_at,version FROM pinoria_companion_progression_f1_old;
DROP TABLE pinoria_companion_progression_f1_old;
CREATE INDEX idx_pinoria_companion_progression_ready ON pinoria_companion_progression(state,materialization_level,companion_id);
CREATE TRIGGER pinoria_companion_feed_context_guard BEFORE INSERT ON pinoria_companion_feed_events
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_companions c
  JOIN pinoria_companion_progression p ON p.companion_id=c.id
  JOIN student_visits v ON v.id=NEW.visit_id
  WHERE c.id=NEW.companion_id AND c.student_profile_id=NEW.student_profile_id AND c.status='ACTIVE'
    AND p.materialization_level=NEW.materialization_level AND p.state='GROWING'
    AND p.stage_feed_count+1=NEW.stage_feed_number
    AND v.student_profile_id=NEW.student_profile_id AND v.checked_out_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_CONTEXT_INVALID'); END;CREATE TRIGGER pinoria_companion_progress_feed_event_guard BEFORE UPDATE ON pinoria_companion_progression
WHEN NEW.stage_feed_count>OLD.stage_feed_count AND NOT EXISTS(
  SELECT 1 FROM pinoria_companion_feed_events f WHERE f.companion_id=NEW.companion_id
    AND f.materialization_level=OLD.materialization_level AND f.stage_feed_number=NEW.stage_feed_count
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_FEED_EVENT_REQUIRED'); END;
CREATE TRIGGER pinoria_companion_ready_snapshot_guard BEFORE UPDATE ON pinoria_companion_progression
WHEN NEW.state='READY_FOR_RITUAL' AND (
  json_extract(NEW.readiness_rule_snapshot_json,'$.fromLevel')<>NEW.materialization_level
  OR json_extract(NEW.readiness_rule_snapshot_json,'$.toLevel')<>NEW.materialization_level+1
  OR EXISTS(SELECT 1 FROM json_each(json_extract(NEW.readiness_rule_snapshot_json,'$.requirements')) r
    WHERE json_extract(r.value,'$.kind') NOT IN ('FEED_FRUIT','CREDENTIAL'))
  OR EXISTS(SELECT 1 FROM json_each(json_extract(NEW.readiness_rule_snapshot_json,'$.requirements')) r
    WHERE json_extract(r.value,'$.kind')='FEED_FRUIT' AND NEW.stage_feed_count<json_extract(r.value,'$.amount'))
  OR EXISTS(SELECT 1 FROM json_each(json_extract(NEW.readiness_rule_snapshot_json,'$.requirements')) r
    WHERE json_extract(r.value,'$.kind')='CREDENTIAL' AND NOT EXISTS(
      SELECT 1 FROM pinoria_competency_credentials cc JOIN pinoria_companions c ON c.student_profile_id=cc.student_profile_id
      WHERE c.id=NEW.companion_id AND cc.credential_key=json_extract(r.value,'$.credentialKey')
    ))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_READINESS_EVIDENCE_INVALID'); END;

-- Immutable ritual history now carries the exact effective rule snapshot.
ALTER TABLE pinoria_companion_materialization_events RENAME TO pinoria_companion_materialization_events_f1_old;
CREATE TABLE pinoria_companion_materialization_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),  companion_id TEXT NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  from_level INTEGER NOT NULL CHECK(from_level>=1),
  to_level INTEGER NOT NULL CHECK(to_level=from_level+1),
  readiness_rule_key TEXT NOT NULL CHECK(length(trim(readiness_rule_key)) BETWEEN 1 AND 160),
  readiness_rule_snapshot_json TEXT NOT NULL CHECK(json_valid(readiness_rule_snapshot_json)),
  presentation_id TEXT NOT NULL UNIQUE REFERENCES pinoria_tv_presentation_events(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(companion_id,from_level,to_level)
);
INSERT INTO pinoria_companion_materialization_events(id,companion_id,visit_id,from_level,to_level,readiness_rule_key,readiness_rule_snapshot_json,presentation_id,created_at)
SELECT id,companion_id,visit_id,from_level,to_level,readiness_rule_key,
  CASE readiness_rule_key
    WHEN 'FEED_2' THEN json_object('schemaVersion',1,'fromLevel',1,'toLevel',2,'requirements',json_array(json_object('kind','FEED_FRUIT','amount',2)))
    ELSE json_object('schemaVersion',1,'fromLevel',2,'toLevel',3,'requirements',json_array(json_object('kind','FEED_FRUIT','amount',5),json_object('kind','CREDENTIAL','credentialKey','WATER_SIGIL'))) END,
  presentation_id,created_at FROM pinoria_companion_materialization_events_f1_old;
DROP TABLE pinoria_companion_materialization_events_f1_old;
CREATE INDEX idx_pinoria_companion_materialization_history ON pinoria_companion_materialization_events(companion_id,created_at,id);
CREATE TRIGGER pinoria_companion_materialization_update_guard BEFORE UPDATE ON pinoria_companion_materialization_events BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_MATERIALIZATION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_companion_materialization_delete_guard BEFORE DELETE ON pinoria_companion_materialization_events BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_MATERIALIZATION_IMMUTABLE'); END;