-- Workforce Week Control: additive per-Center/TermWeek manual overrides.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_week_controls (
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  term_week_id TEXT NOT NULL REFERENCES term_weeks(id) ON DELETE RESTRICT,
  availability_override TEXT CHECK (availability_override IS NULL OR availability_override IN ('FORCE_OPEN','FORCE_LOCKED')),
  availability_override_until TEXT,
  planning_override TEXT CHECK (planning_override IS NULL OR planning_override IN ('FORCE_OPEN','FORCE_LOCKED')),
  planning_override_until TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  last_mutation_id TEXT NOT NULL,
  PRIMARY KEY(center_id, term_week_id),
  CHECK ((availability_override='FORCE_OPEN' AND availability_override_until IS NOT NULL) OR availability_override<>'FORCE_OPEN' OR availability_override IS NULL),
  CHECK ((planning_override='FORCE_OPEN' AND planning_override_until IS NOT NULL) OR planning_override<>'FORCE_OPEN' OR planning_override IS NULL)
);

CREATE TRIGGER workforce_week_control_context_insert
BEFORE INSERT ON workforce_week_controls
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_WEEK_CONTROL_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1 FROM term_weeks w
    JOIN terms t ON t.id=w.term_id
    WHERE w.id=NEW.term_week_id AND t.center_id=NEW.center_id
  );
END;

CREATE TRIGGER workforce_week_control_context_update
BEFORE UPDATE OF center_id,term_week_id ON workforce_week_controls
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_WEEK_CONTROL_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1 FROM term_weeks w
    JOIN terms t ON t.id=w.term_id
    WHERE w.id=NEW.term_week_id AND t.center_id=NEW.center_id
  );
END;
DROP TRIGGER workforce_availability_submitted_immutable;
DROP TRIGGER workforce_availability_submission_update_guard;
DROP TRIGGER workforce_availability_item_context_insert;
DROP TRIGGER workforce_availability_item_delete_draft_only;

CREATE TRIGGER workforce_availability_submission_update_guard
BEFORE UPDATE ON workforce_availability_submissions
WHEN OLD.status IN ('DRAFT','SUBMITTED')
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
      AND s.status IN ('DRAFT','SUBMITTED')
      AND NEW.work_date BETWEEN tw.start_date AND tw.end_date
      AND st.center_id = s.center_id
      AND st.status = 'ACTIVE'
  );
END;

CREATE TRIGGER workforce_availability_item_delete_open_lifecycle
BEFORE DELETE ON workforce_availability_items
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_AVAILABILITY_LIFECYCLE_IMMUTABLE')
  WHERE EXISTS (
    SELECT 1 FROM workforce_availability_submissions
    WHERE id = OLD.submission_id AND status NOT IN ('DRAFT','SUBMITTED')
  );
END;
