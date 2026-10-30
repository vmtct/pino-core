-- PAP-1202: one canonical HO global-week lock; no duplicate Center/week states.
-- Retain every existing Center-specific lock, registration flag, assignment and audit row.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_global_termweek_locks (
  term_week_id TEXT PRIMARY KEY NOT NULL REFERENCES term_weeks(id) ON DELETE RESTRICT,
  registration_locked INTEGER NOT NULL CHECK(registration_locked IN (0,1)),
  version INTEGER NOT NULL CHECK(version > 0),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  last_mutation_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TRIGGER workforce_global_termweek_lock_global_insert
BEFORE INSERT ON workforce_global_termweek_locks
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_TERM_WEEK_REQUIRED')
  WHERE NOT EXISTS (
    SELECT 1 FROM term_weeks w JOIN terms t ON t.id=w.term_id
    WHERE w.id=NEW.term_week_id AND t.scope_type='GLOBAL'
  );
END;

CREATE TRIGGER workforce_global_termweek_lock_identity_update
BEFORE UPDATE OF term_week_id ON workforce_global_termweek_locks
WHEN NEW.term_week_id<>OLD.term_week_id
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_IDENTITY_IMMUTABLE'); END;

-- Every Center read derives the same lock from the GLOBAL TermWeek id.
-- SQL fences protect against mutations that race a HO toggle after an API read.
CREATE TRIGGER workforce_global_week_block_center_insert
BEFORE INSERT ON workforce_week_controls
WHEN EXISTS(SELECT 1 FROM workforce_global_termweek_locks g
  WHERE g.term_week_id=NEW.term_week_id AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE TRIGGER workforce_global_week_block_center_update
BEFORE UPDATE ON workforce_week_controls
WHEN EXISTS(SELECT 1 FROM workforce_global_termweek_locks g
  WHERE g.term_week_id=NEW.term_week_id AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE TRIGGER workforce_global_week_block_submission_insert
BEFORE INSERT ON workforce_availability_submissions
WHEN EXISTS(SELECT 1 FROM workforce_global_termweek_locks g
  WHERE g.term_week_id=NEW.term_week_id AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE TRIGGER workforce_global_week_block_submission_update
BEFORE UPDATE ON workforce_availability_submissions
WHEN EXISTS(SELECT 1 FROM workforce_global_termweek_locks g
  WHERE g.term_week_id=OLD.term_week_id AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE TRIGGER workforce_global_week_block_availability_item_insert
BEFORE INSERT ON workforce_availability_items
WHEN EXISTS(SELECT 1 FROM workforce_availability_submissions s
 JOIN workforce_global_termweek_locks g ON g.term_week_id=s.term_week_id
 WHERE s.id=NEW.submission_id AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE TRIGGER workforce_global_week_block_availability_item_delete
BEFORE DELETE ON workforce_availability_items
WHEN EXISTS(SELECT 1 FROM workforce_availability_submissions s
 JOIN workforce_global_termweek_locks g ON g.term_week_id=s.term_week_id
 WHERE s.id=OLD.submission_id AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE TRIGGER workforce_global_week_block_availability_item_update
BEFORE UPDATE ON workforce_availability_items
WHEN EXISTS(SELECT 1 FROM workforce_availability_submissions s
 JOIN workforce_global_termweek_locks g ON g.term_week_id=s.term_week_id
 WHERE s.id IN (OLD.submission_id,NEW.submission_id) AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE TRIGGER workforce_global_week_block_assignment_insert
BEFORE INSERT ON workforce_shift_assignments
WHEN EXISTS(SELECT 1 FROM workforce_global_termweek_locks g
  WHERE g.term_week_id=NEW.term_week_id AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE TRIGGER workforce_global_week_block_assignment_update
BEFORE UPDATE ON workforce_shift_assignments
WHEN EXISTS(SELECT 1 FROM workforce_global_termweek_locks g
  WHERE g.term_week_id=OLD.term_week_id AND g.registration_locked=1)
BEGIN SELECT RAISE(ABORT,'WORKFORCE_GLOBAL_WEEK_LOCKED'); END;

CREATE INDEX idx_workforce_global_week_lock_on
ON workforce_global_termweek_locks(registration_locked,term_week_id)
WHERE registration_locked=1;
