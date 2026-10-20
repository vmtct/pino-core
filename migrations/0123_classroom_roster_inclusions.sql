-- PAP-798: one persisted manual addition per student and recurring classroom day.
-- No Session, Participation, Attendance, Diary or subscription FK.
PRAGMA foreign_keys = ON;

CREATE TABLE classroom_roster_inclusions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  local_date TEXT NOT NULL CHECK (local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(local_date)=local_date),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  added_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  added_at TEXT NOT NULL,
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK (length(idempotency_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64),
  UNIQUE(running_class_id,local_date,student_profile_id)
);

CREATE INDEX idx_classroom_roster_inclusions_day
  ON classroom_roster_inclusions(center_id,local_date,running_class_id);

CREATE TRIGGER classroom_roster_inclusion_valid_context BEFORE INSERT ON classroom_roster_inclusions
WHEN NOT EXISTS (
  SELECT 1 FROM running_classes rc
  JOIN learning_spaces space ON space.id=rc.learning_space_id
  JOIN student_profiles student ON student.id=NEW.student_profile_id
  WHERE rc.id=NEW.running_class_id AND rc.center_id=NEW.center_id
    AND rc.status='ACTIVE' AND space.status='ACTIVE' AND student.status='ACTIVE'
    AND rc.weekday_iso=(CASE CAST(strftime('%w',NEW.local_date) AS INTEGER)
      WHEN 0 THEN 7 ELSE CAST(strftime('%w',NEW.local_date) AS INTEGER) END)
)
OR EXISTS (
  SELECT 1 FROM calendar_exclusions x
  JOIN running_classes rc ON rc.id=NEW.running_class_id
  WHERE x.center_id=NEW.center_id AND x.starts_on_local_date<=NEW.local_date
    AND NEW.local_date<x.ends_before_local_date
    AND x.created_at<=NEW.added_at
    AND (x.archived_at IS NULL OR x.archived_at>NEW.added_at)
    AND (x.scope_type='HOUSE'
      OR (x.scope_type='PATH' AND x.path_program_id=rc.path_program_id)
      OR (x.scope_type='RUNNING_CLASS' AND x.running_class_id=NEW.running_class_id))
)
BEGIN SELECT RAISE(ABORT,'CLASSROOM_ROSTER_CONTEXT_INVALID'); END;

CREATE TRIGGER classroom_roster_inclusion_immutable_update BEFORE UPDATE ON classroom_roster_inclusions
BEGIN SELECT RAISE(ABORT,'CLASSROOM_ROSTER_INCLUSION_IMMUTABLE'); END;

CREATE TRIGGER classroom_roster_inclusion_immutable_delete BEFORE DELETE ON classroom_roster_inclusions
BEGIN SELECT RAISE(ABORT,'CLASSROOM_ROSTER_INCLUSION_IMMUTABLE'); END;
