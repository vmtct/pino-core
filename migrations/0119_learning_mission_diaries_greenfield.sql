-- PAP-724 canonical Student x teaching occurrence x selected Mission, source-only.
-- No named D1 execution. Soft relations intentionally have no blocking cross-entity FKs.
CREATE TABLE IF NOT EXISTS learning_mission_diaries (
 id TEXT PRIMARY KEY NOT NULL,
 student_id TEXT NOT NULL,
 teaching_context_key TEXT NOT NULL CHECK(length(trim(teaching_context_key)) BETWEEN 1 AND 160),
 mission_id TEXT,
 mission_code_snapshot TEXT NOT NULL CHECK(length(trim(mission_code_snapshot)) BETWEEN 2 AND 64),
 mission_name_snapshot TEXT NOT NULL CHECK(length(trim(mission_name_snapshot)) BETWEEN 1 AND 160),
 status TEXT NOT NULL CHECK(status IN ('REGISTERED','CLOSED')),
 mission_completed INTEGER CHECK(mission_completed IN (0,1)),
 interest INTEGER CHECK(interest IS NULL OR interest BETWEEN 1 AND 5),
 notes TEXT,
 session_id TEXT,
 running_class_id TEXT,
 session_participation_id TEXT,
 learning_owner_staff_id TEXT,
 reconciliation_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(reconciliation_status IN ('PENDING','READY','CONFLICT')),
 reconciliation_diagnostics_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(reconciliation_diagnostics_json)),
 registered_at TEXT NOT NULL,
 registered_by_user_id TEXT NOT NULL,
 closed_at TEXT,
 closed_by_user_id TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 UNIQUE(student_id,teaching_context_key,mission_code_snapshot),
 CHECK((status='REGISTERED' AND mission_completed IS NULL AND closed_at IS NULL AND closed_by_user_id IS NULL)
    OR (status='CLOSED' AND mission_completed IS NOT NULL AND closed_at IS NOT NULL AND closed_by_user_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_learning_mission_diary_student ON learning_mission_diaries(student_id,registered_at,id);
CREATE INDEX IF NOT EXISTS idx_learning_mission_diary_status ON learning_mission_diaries(status,registered_at,id);
CREATE TRIGGER IF NOT EXISTS learning_mission_diary_immutable_identity BEFORE UPDATE OF student_id,teaching_context_key,mission_code_snapshot,mission_name_snapshot,registered_at,registered_by_user_id ON learning_mission_diaries
BEGIN SELECT RAISE(ABORT,'LEARNING_DIARY_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS learning_mission_diary_no_delete BEFORE DELETE ON learning_mission_diaries
BEGIN SELECT RAISE(ABORT,'LEARNING_DIARY_DELETE_DENIED'); END;
