-- PNR-COMP/F1-PROGRESSION runtime migration DRAFT.
-- DO NOT place in migrations/ until WARD 0066/0067 land and main is rechecked.
-- Goal: replace legacy level-specific DB checks with species-authored progression rules.

PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

-- 1) Generalize competency credential keys.
ALTER TABLE pinoria_competency_credentials RENAME TO pinoria_competency_credentials_f1_old;
CREATE TABLE pinoria_competency_credentials (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  credential_key TEXT NOT NULL CHECK(length(trim(credential_key)) BETWEEN 1 AND 120),
  source_classroom_diary_id TEXT NOT NULL REFERENCES classroom_diaries(id) ON DELETE RESTRICT,
  assessed_by_staff_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  assessment_note TEXT CHECK(assessment_note IS NULL OR length(trim(assessment_note)) BETWEEN 1 AND 2000),
  awarded_at TEXT NOT NULL,
  UNIQUE(student_profile_id,credential_key)
);
INSERT INTO pinoria_competency_credentials SELECT * FROM pinoria_competency_credentials_f1_old;
DROP TABLE pinoria_competency_credentials_f1_old;
CREATE INDEX idx_pinoria_competency_student ON pinoria_competency_credentials(student_profile_id,credential_key,awarded_at,id);
CREATE TRIGGER pinoria_competency_update_guard BEFORE UPDATE ON pinoria_competency_credentials BEGIN SELECT RAISE(ABORT,'PINORIA_COMPETENCY_CREDENTIAL_IMMUTABLE'); END;
CREATE TRIGGER pinoria_competency_delete_guard BEFORE DELETE ON pinoria_competency_credentials BEGIN SELECT RAISE(ABORT,'PINORIA_COMPETENCY_CREDENTIAL_IMMUTABLE'); END;

-- 2) Allow feed history for any materialization level.
ALTER TABLE pinoria_companion_feed_events RENAME TO pinoria_companion_feed_events_f1_old;
CREATE TABLE pinoria_companion_feed_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  companion_id TEXT NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  materialization_level INTEGER NOT NULL CHECK(materialization_level>=1),
  stage_feed_number INTEGER NOT NULL CHECK(stage_feed_number>=1),
  resource_ledger_id TEXT NOT NULL UNIQUE REFERENCES pinoria_resource_ledger(id) ON DELETE RESTRICT,
  fed_at TEXT NOT NULL,
  UNIQUE(companion_id,materialization_level,stage_feed_number)
);
INSERT INTO pinoria_companion_feed_events SELECT * FROM pinoria_companion_feed_events_f1_old;
DROP TABLE pinoria_companion_feed_events_f1_old;
CREATE INDEX idx_pinoria_companion_feed_history ON pinoria_companion_feed_events(companion_id,materialization_level,stage_feed_number);
-- 3) Generalize current progression readiness evidence.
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
-- 4) Preserve the exact effective rule used by each completed ritual.
ALTER TABLE pinoria_companion_materialization_events RENAME TO pinoria_companion_materialization_events_f1_old;
CREATE TABLE pinoria_companion_materialization_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  companion_id TEXT NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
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

-- 5) Promotion-time trigger rewrite requirements:
--    a) feed insert increments only stage-local count; no cross-stage carry.
--    b) resolve transition from species.metadata_json.catalogV1.transitions where fromLevel=current level.
--    c) legacy species without catalogV1 use canonical 1->2 and 2->3 fallback only.
--    d) READY iff every requirement is satisfied: feed amount AND every credential key exists.
--    e) unknown/malformed requirement kinds never mark READY.
--    f) when READY, persist both deterministic readiness_rule_key and full rule snapshot JSON.
--    g) credential award re-evaluates all GROWING companions owned by that learner without consuming/resetting feeds.
--    h) ritual copies persisted snapshot into immutable materialization history, then resets feed count to zero.
--
-- Promotion gate: turn this file into the next migration number only after WARD 0066/0067 are in main,
-- rebase F1 onto current main, then run migration + legacy readiness/ritual suites against a fresh D1.
