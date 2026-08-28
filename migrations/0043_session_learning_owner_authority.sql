PRAGMA foreign_keys = ON;

CREATE TABLE session_learning_owners (
  session_id TEXT PRIMARY KEY NOT NULL
    REFERENCES sessions(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL
    REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  assigned_at TEXT NOT NULL,
  assigned_by_user_id TEXT
    REFERENCES access_users(id) ON DELETE RESTRICT,
  assignment_source TEXT NOT NULL
    CHECK (assignment_source IN ('OPERATOR','MIGRATION')),
  last_command_idempotency_key_hash TEXT
    CHECK (last_command_idempotency_key_hash IS NULL OR length(last_command_idempotency_key_hash)=64),
  change_reason TEXT CHECK (
    change_reason IS NULL OR length(trim(change_reason)) BETWEEN 1 AND 500
  ),
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (
    (assignment_source='OPERATOR' AND assigned_by_user_id IS NOT NULL)
    OR (assignment_source='MIGRATION' AND assigned_by_user_id IS NULL)
  )
);

CREATE INDEX idx_session_learning_owners_staff
  ON session_learning_owners(staff_member_id, session_id);
INSERT INTO session_learning_owners(
  session_id,staff_member_id,assigned_at,assigned_by_user_id,
  assignment_source,change_reason,updated_at,version
)
SELECT
  p.session_id,
  d.learning_owner_staff_id,
  MIN(d.created_at),
  NULL,
  'MIGRATION',
  'Backfilled from pre-authority Classroom Diary',
  MAX(d.updated_at),
  1
FROM classroom_diaries d
JOIN session_participations p ON p.id=d.session_participation_id
GROUP BY p.session_id,d.learning_owner_staff_id;

CREATE TRIGGER session_learning_owners_immutable_delete
BEFORE DELETE ON session_learning_owners
BEGIN
  SELECT RAISE(ABORT, 'SESSION_LEARNING_OWNER_IMMUTABLE');
END;
CREATE TRIGGER classroom_diary_learning_owner_insert_guard
BEFORE INSERT ON classroom_diaries
WHEN NOT EXISTS (
  SELECT 1
  FROM session_participations p
  JOIN session_learning_owners o ON o.session_id = p.session_id
  WHERE p.id = NEW.session_participation_id
    AND o.staff_member_id = NEW.learning_owner_staff_id
)
BEGIN
  SELECT RAISE(ABORT, 'DIARY_LEARNING_OWNER_MISMATCH');
END;

CREATE TRIGGER classroom_diary_learning_owner_update_guard
BEFORE UPDATE OF learning_owner_staff_id, session_participation_id ON classroom_diaries
WHEN NOT EXISTS (
  SELECT 1
  FROM session_participations p
  JOIN session_learning_owners o ON o.session_id = p.session_id
  WHERE p.id = NEW.session_participation_id
    AND o.staff_member_id = NEW.learning_owner_staff_id
)
BEGIN
  SELECT RAISE(ABORT, 'DIARY_LEARNING_OWNER_MISMATCH');
END;
