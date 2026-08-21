-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_timekeeping_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  assignment_id TEXT REFERENCES workforce_shift_assignments(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  check_in_at TEXT NOT NULL,
  check_out_at TEXT,
  close_mutation_id TEXT CHECK (close_mutation_id IS NULL OR (length(close_mutation_id) = 36 AND lower(close_mutation_id) = close_mutation_id AND substr(close_mutation_id, 15, 1) = '7')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (status = 'OPEN' AND check_out_at IS NULL AND close_mutation_id IS NULL)
    OR
    (status = 'CLOSED' AND check_out_at IS NOT NULL AND close_mutation_id IS NOT NULL AND check_out_at > check_in_at)
  )
);

CREATE UNIQUE INDEX idx_workforce_timekeeping_one_open
  ON workforce_timekeeping_sessions(staff_member_id) WHERE status = 'OPEN';
CREATE INDEX idx_workforce_timekeeping_staff_date
  ON workforce_timekeeping_sessions(staff_member_id, work_date, check_in_at);
CREATE INDEX idx_workforce_timekeeping_center_date
  ON workforce_timekeeping_sessions(center_id, work_date, check_in_at);

CREATE TRIGGER workforce_timekeeping_insert_guard
BEFORE INSERT ON workforce_timekeeping_sessions
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_TIMEKEEPING_CREATE_OPEN_ONLY')
  WHERE NEW.status <> 'OPEN';
  SELECT RAISE(ABORT, 'WORKFORCE_TIMEKEEPING_ASSIGNMENT_INVALID')
  WHERE NEW.assignment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    WHERE a.id = NEW.assignment_id
      AND a.status = 'ACTIVE'
      AND a.staff_member_id = NEW.staff_member_id
      AND a.center_id = NEW.center_id
      AND a.work_date = NEW.work_date
  );
END;

CREATE TRIGGER workforce_timekeeping_close_only
BEFORE UPDATE ON workforce_timekeeping_sessions
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_TIMEKEEPING_IMMUTABLE')
  WHERE NEW.id <> OLD.id
     OR NEW.staff_member_id <> OLD.staff_member_id
     OR NEW.center_id <> OLD.center_id
     OR NEW.assignment_id IS NOT OLD.assignment_id
     OR NEW.work_date <> OLD.work_date
     OR NEW.check_in_at <> OLD.check_in_at
     OR NEW.created_at <> OLD.created_at;
  SELECT RAISE(ABORT, 'WORKFORCE_TIMEKEEPING_CLOSE_ONLY')
  WHERE NOT (
    OLD.status = 'OPEN' AND NEW.status = 'CLOSED'
    AND OLD.check_out_at IS NULL AND NEW.check_out_at IS NOT NULL
    AND OLD.close_mutation_id IS NULL AND NEW.close_mutation_id IS NOT NULL
    AND NEW.check_out_at > OLD.check_in_at
  );
END;

CREATE TRIGGER workforce_timekeeping_no_delete
BEFORE DELETE ON workforce_timekeeping_sessions
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_TIMEKEEPING_DELETE_FORBIDDEN');
END;
