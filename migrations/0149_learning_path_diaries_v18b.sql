-- PAP-724 V18b greenfield *Path Diary* storage, not legacy classroom_diaries.
-- One Student x actual teachingContextKey x Path parent; child Mission results can be
-- saved while parent stays REGISTERED. No Session FK, Attendance, PLS or billing hooks.
-- Separate authenticated Core writer, media and reconciliation are NOT implied by this migration.
PRAGMA foreign_keys=ON;

CREATE TABLE learning_path_diaries (
  id TEXT PRIMARY KEY NOT NULL,
  center_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  teaching_context_key TEXT NOT NULL CHECK(length(trim(teaching_context_key)) BETWEEN 1 AND 160),
  path_key TEXT NOT NULL CHECK(length(trim(path_key)) BETWEEN 1 AND 160),
  running_class_id TEXT,
  status TEXT NOT NULL DEFAULT 'REGISTERED' CHECK(status IN ('REGISTERED','CLOSED')),
  interest INTEGER CHECK(interest IS NULL OR interest BETWEEN 1 AND 4),
  notes TEXT,
  difficulty TEXT,
  draft_saved_at TEXT,
  draft_saved_by_user_id TEXT,
  registered_at TEXT NOT NULL,
  registered_by_user_id TEXT NOT NULL,
  closed_at TEXT,
  closed_by_user_id TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(student_id,teaching_context_key,path_key),
  CHECK ((draft_saved_at IS NULL)=(draft_saved_by_user_id IS NULL)),
  CHECK ((status='REGISTERED' AND closed_at IS NULL AND closed_by_user_id IS NULL)
     OR (status='CLOSED' AND closed_at IS NOT NULL AND closed_by_user_id IS NOT NULL
         AND interest IS NOT NULL AND length(trim(coalesce(notes,'')))>0
         AND (interest<>1 OR length(trim(coalesce(difficulty,'')))>0)))
);
CREATE INDEX idx_learning_path_diary_scope
 ON learning_path_diaries(center_id,teaching_context_key,status);
CREATE INDEX idx_learning_path_diary_student
 ON learning_path_diaries(student_id,registered_at,id);

CREATE TABLE learning_path_diary_missions (
  id TEXT PRIMARY KEY NOT NULL,
  diary_id TEXT NOT NULL REFERENCES learning_path_diaries(id) ON DELETE RESTRICT,
  mission_id TEXT,
  mission_code_snapshot TEXT NOT NULL CHECK(length(trim(mission_code_snapshot)) BETWEEN 1 AND 64),
  mission_name_snapshot TEXT NOT NULL CHECK(length(trim(mission_name_snapshot)) BETWEEN 1 AND 160),
  ordinal INTEGER NOT NULL CHECK(ordinal>=1),
  completed INTEGER CHECK(completed IN (0,1)),
  outcome_saved_at TEXT,
  outcome_saved_by_user_id TEXT,
  assigned_at TEXT NOT NULL,
  assigned_by_user_id TEXT NOT NULL,
  UNIQUE(diary_id,mission_code_snapshot),
  UNIQUE(diary_id,ordinal),
  CHECK ((outcome_saved_at IS NULL)=(outcome_saved_by_user_id IS NULL)),
  CHECK (outcome_saved_at IS NOT NULL OR completed IS NULL)
);
CREATE INDEX idx_learning_path_diary_missions_parent
 ON learning_path_diary_missions(diary_id,ordinal);
CREATE TRIGGER learning_path_diary_identity_guard BEFORE UPDATE OF
 center_id,student_id,teaching_context_key,path_key,registered_at,registered_by_user_id
 ON learning_path_diaries BEGIN
 SELECT RAISE(ABORT,'PATH_DIARY_IDENTITY_IMMUTABLE');
END;
CREATE TRIGGER learning_path_diary_no_delete BEFORE DELETE ON learning_path_diaries
 BEGIN SELECT RAISE(ABORT,'PATH_DIARY_DELETE_DENIED'); END;
CREATE TRIGGER learning_path_diary_no_mutation_after_close BEFORE UPDATE ON learning_path_diaries
WHEN OLD.status='CLOSED' BEGIN SELECT RAISE(ABORT,'PATH_DIARY_CLOSED'); END;
CREATE TRIGGER learning_path_diary_mission_append_gate BEFORE INSERT ON learning_path_diary_missions
BEGIN
 SELECT RAISE(ABORT,'PATH_DIARY_NOT_OPEN') WHERE NOT EXISTS (
   SELECT 1 FROM learning_path_diaries WHERE id=NEW.diary_id AND status='REGISTERED');
 SELECT RAISE(ABORT,'PATH_DIARY_DRAFT_NOT_SAVED') WHERE EXISTS(
   SELECT 1 FROM learning_path_diaries p WHERE p.id=NEW.diary_id
   AND p.draft_saved_at IS NULL AND EXISTS(
     SELECT 1 FROM learning_path_diary_missions m WHERE m.diary_id=p.id));
 SELECT RAISE(ABORT,'PATH_DIARY_SAVE_ALL_BEFORE_APPEND') WHERE EXISTS(
   SELECT 1 FROM learning_path_diary_missions m WHERE m.diary_id=NEW.diary_id
   AND (m.completed IS NOT 1 OR m.outcome_saved_at IS NULL));
END;
CREATE TRIGGER learning_path_diary_mission_outcome_guard BEFORE UPDATE ON learning_path_diary_missions
BEGIN
 SELECT RAISE(ABORT,'PATH_DIARY_MISSION_IDENTITY_IMMUTABLE') WHERE
   NEW.id<>OLD.id OR NEW.diary_id<>OLD.diary_id OR NEW.mission_id IS NOT OLD.mission_id
   OR NEW.mission_code_snapshot<>OLD.mission_code_snapshot OR NEW.mission_name_snapshot<>OLD.mission_name_snapshot
   OR NEW.ordinal<>OLD.ordinal OR NEW.assigned_at<>OLD.assigned_at OR NEW.assigned_by_user_id<>OLD.assigned_by_user_id;
 SELECT RAISE(ABORT,'PATH_DIARY_CLOSED') WHERE NOT EXISTS(
   SELECT 1 FROM learning_path_diaries WHERE id=OLD.diary_id AND status='REGISTERED');
END;
CREATE TRIGGER learning_path_diary_mission_no_delete BEFORE DELETE ON learning_path_diary_missions
 BEGIN SELECT RAISE(ABORT,'PATH_DIARY_MISSION_DELETE_DENIED'); END;
CREATE TRIGGER learning_path_diary_close_gate BEFORE UPDATE OF status ON learning_path_diaries
WHEN NEW.status='CLOSED'
BEGIN
 SELECT RAISE(ABORT,'PATH_DIARY_ALREADY_CLOSED') WHERE OLD.status<>'REGISTERED';
 SELECT RAISE(ABORT,'PATH_DIARY_MISSIONS_NOT_SAVED') WHERE NOT EXISTS(
   SELECT 1 FROM learning_path_diary_missions WHERE diary_id=OLD.id)
   OR EXISTS(SELECT 1 FROM learning_path_diary_missions WHERE diary_id=OLD.id
     AND (completed IS NULL OR outcome_saved_at IS NULL));
END;
-- Private R2 evidence is a future authenticated writer precondition; not inferred from SQL.
