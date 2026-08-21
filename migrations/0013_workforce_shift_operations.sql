-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_shift_templates (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 64),
  display_label TEXT NOT NULL CHECK (length(trim(display_label)) BETWEEN 1 AND 160),
  start_local_time TEXT NOT NULL CHECK (start_local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_local_time <= '23:59'),
  end_local_time TEXT NOT NULL CHECK (end_local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_local_time <= '23:59' AND end_local_time > start_local_time),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(center_id, code)
);

CREATE INDEX idx_workforce_shift_templates_center_status
  ON workforce_shift_templates(center_id, status, start_local_time);

CREATE TRIGGER workforce_shift_template_status_only
BEFORE UPDATE ON workforce_shift_templates
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_IMMUTABLE')
  WHERE NEW.id <> OLD.id
     OR NEW.center_id <> OLD.center_id
     OR NEW.code <> OLD.code
     OR NEW.display_label <> OLD.display_label
     OR NEW.start_local_time <> OLD.start_local_time
     OR NEW.end_local_time <> OLD.end_local_time
     OR NEW.created_at <> OLD.created_at;
END;

CREATE TRIGGER workforce_shift_template_no_delete
BEFORE DELETE ON workforce_shift_templates
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_DELETE_FORBIDDEN');
END;

CREATE TABLE workforce_availability_submissions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  term_week_id TEXT NOT NULL REFERENCES term_weeks(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'SUBMITTED')),
  version INTEGER NOT NULL CHECK (version > 0),
  last_mutation_id TEXT NOT NULL CHECK (length(last_mutation_id) = 36 AND lower(last_mutation_id) = last_mutation_id AND substr(last_mutation_id, 15, 1) = '7'),
  submitted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(staff_member_id, term_week_id),
  CHECK ((status = 'DRAFT' AND submitted_at IS NULL) OR (status = 'SUBMITTED' AND submitted_at IS NOT NULL))
);

CREATE INDEX idx_workforce_availability_submissions_week
  ON workforce_availability_submissions(center_id, term_week_id, status);

CREATE TRIGGER workforce_availability_submission_center_insert
BEFORE INSERT ON workforce_availability_submissions
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_TERM_WEEK_CENTER_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM term_weeks tw JOIN terms t ON t.id = tw.term_id
    WHERE tw.id = NEW.term_week_id AND t.center_id = NEW.center_id
  );
END;

CREATE TRIGGER workforce_availability_submitted_immutable
BEFORE UPDATE ON workforce_availability_submissions
WHEN OLD.status = 'SUBMITTED'
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_SUBMITTED_IMMUTABLE');
END;

CREATE TRIGGER workforce_availability_submission_update_guard
BEFORE UPDATE ON workforce_availability_submissions
WHEN OLD.status = 'DRAFT'
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_IDENTITY_IMMUTABLE')
  WHERE NEW.id <> OLD.id
     OR NEW.staff_member_id <> OLD.staff_member_id
     OR NEW.center_id <> OLD.center_id
     OR NEW.term_week_id <> OLD.term_week_id
     OR NEW.created_at <> OLD.created_at;
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_VERSION_INVALID')
  WHERE NEW.version <> OLD.version + 1;
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_TRANSITION_INVALID')
  WHERE NEW.status NOT IN ('DRAFT', 'SUBMITTED');
END;

CREATE TRIGGER workforce_availability_submission_no_delete
BEFORE DELETE ON workforce_availability_submissions
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_DELETE_FORBIDDEN');
END;

CREATE TABLE workforce_availability_items (
  submission_id TEXT NOT NULL REFERENCES workforce_availability_submissions(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  shift_template_id TEXT NOT NULL REFERENCES workforce_shift_templates(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  PRIMARY KEY(submission_id, work_date, shift_template_id)
);

CREATE TRIGGER workforce_availability_item_context_insert
BEFORE INSERT ON workforce_availability_items
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_ITEM_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1
    FROM workforce_availability_submissions s
    JOIN term_weeks tw ON tw.id = s.term_week_id
    JOIN workforce_shift_templates st ON st.id = NEW.shift_template_id
    WHERE s.id = NEW.submission_id
      AND s.status = 'DRAFT'
      AND NEW.work_date BETWEEN tw.start_date AND tw.end_date
      AND st.center_id = s.center_id
      AND st.status = 'ACTIVE'
  );
END;

CREATE TRIGGER workforce_availability_item_no_update
BEFORE UPDATE ON workforce_availability_items
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_ITEM_UPDATE_FORBIDDEN');
END;

CREATE TRIGGER workforce_availability_item_delete_draft_only
BEFORE DELETE ON workforce_availability_items
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_SUBMITTED_IMMUTABLE')
  WHERE EXISTS (
    SELECT 1 FROM workforce_availability_submissions
    WHERE id = OLD.submission_id AND status <> 'DRAFT'
  );
END;

CREATE TABLE workforce_shift_assignments (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  shift_template_id TEXT NOT NULL REFERENCES workforce_shift_templates(id) ON DELETE RESTRICT,
  term_week_id TEXT REFERENCES term_weeks(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'CANCELLED')),
  assigned_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  assigned_at TEXT NOT NULL,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancelled_at TEXT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 240),
  cancellation_mutation_id TEXT CHECK (cancellation_mutation_id IS NULL OR (length(cancellation_mutation_id) = 36 AND lower(cancellation_mutation_id) = cancellation_mutation_id AND substr(cancellation_mutation_id, 15, 1) = '7')),
  replaces_assignment_id TEXT REFERENCES workforce_shift_assignments(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (status = 'ACTIVE' AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND cancellation_mutation_id IS NULL)
    OR
    (status = 'CANCELLED' AND cancelled_by_user_id IS NOT NULL AND cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL AND cancellation_mutation_id IS NOT NULL)
  ),
  CHECK (replaces_assignment_id IS NULL OR replaces_assignment_id <> id)
);

CREATE UNIQUE INDEX idx_workforce_shift_assignments_active_exact
  ON workforce_shift_assignments(staff_member_id, work_date, shift_template_id)
  WHERE status = 'ACTIVE';

CREATE INDEX idx_workforce_shift_assignments_staff_date
  ON workforce_shift_assignments(staff_member_id, work_date, status);
CREATE INDEX idx_workforce_shift_assignments_center_date
  ON workforce_shift_assignments(center_id, work_date, status);

CREATE TRIGGER workforce_shift_assignment_context_insert
BEFORE INSERT ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_CREATE_ACTIVE_ONLY')
  WHERE NEW.status <> 'ACTIVE';
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_CENTER_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_shift_templates
    WHERE id = NEW.shift_template_id AND center_id = NEW.center_id AND status = 'ACTIVE'
  );
  SELECT RAISE(ABORT, 'WORKFORCE_TERM_WEEK_CONTEXT_INVALID')
  WHERE NEW.term_week_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM term_weeks tw JOIN terms t ON t.id = tw.term_id
    WHERE tw.id = NEW.term_week_id
      AND t.center_id = NEW.center_id
      AND NEW.work_date BETWEEN tw.start_date AND tw.end_date
  );
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_REPLACEMENT_INVALID')
  WHERE NEW.replaces_assignment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workforce_shift_assignments old
    WHERE old.id = NEW.replaces_assignment_id
      AND old.status = 'CANCELLED'
      AND old.staff_member_id = NEW.staff_member_id
      AND old.center_id = NEW.center_id
      AND old.work_date = NEW.work_date
  );
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_OVERLAP')
  WHERE NEW.status = 'ACTIVE' AND EXISTS (
    SELECT 1
    FROM workforce_shift_assignments existing
    JOIN workforce_shift_templates existing_template ON existing_template.id = existing.shift_template_id
    JOIN workforce_shift_templates new_template ON new_template.id = NEW.shift_template_id
    WHERE existing.status = 'ACTIVE'
      AND existing.staff_member_id = NEW.staff_member_id
      AND existing.work_date = NEW.work_date
      AND new_template.start_local_time < existing_template.end_local_time
      AND new_template.end_local_time > existing_template.start_local_time
  );
END;


CREATE TRIGGER workforce_shift_assignment_cancel_only
BEFORE UPDATE ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_IMMUTABLE')
  WHERE NEW.id <> OLD.id
     OR NEW.staff_member_id <> OLD.staff_member_id
     OR NEW.center_id <> OLD.center_id
     OR NEW.work_date <> OLD.work_date
     OR NEW.shift_template_id <> OLD.shift_template_id
     OR NEW.term_week_id IS NOT OLD.term_week_id
     OR NEW.assigned_by_user_id <> OLD.assigned_by_user_id
     OR NEW.assigned_at <> OLD.assigned_at
     OR NEW.replaces_assignment_id IS NOT OLD.replaces_assignment_id
     OR NEW.created_at <> OLD.created_at;
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_CANCEL_ONLY')
  WHERE NOT (
    OLD.status = 'ACTIVE' AND NEW.status = 'CANCELLED'
    AND NEW.cancelled_by_user_id IS NOT NULL
    AND NEW.cancelled_at IS NOT NULL
    AND NEW.cancellation_reason IS NOT NULL
    AND NEW.cancellation_mutation_id IS NOT NULL
  );
END;


CREATE TRIGGER workforce_shift_assignment_no_delete
BEFORE DELETE ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_DELETE_FORBIDDEN');
END;
