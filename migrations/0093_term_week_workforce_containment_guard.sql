-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TRIGGER term_weeks_update_workforce_containment
BEFORE UPDATE OF start_date, end_date ON term_weeks
BEGIN
  SELECT RAISE(ABORT, 'TERM_WEEK_WORKFORCE_CONTAINMENT')
  WHERE EXISTS (
    SELECT 1
    FROM workforce_availability_submissions submission
    JOIN workforce_availability_items item
      ON item.submission_id = submission.id
    WHERE submission.term_week_id = OLD.id
      AND (item.work_date < NEW.start_date OR item.work_date > NEW.end_date)
  )
  OR EXISTS (
    SELECT 1
    FROM workforce_shift_assignments assignment
    WHERE assignment.term_week_id = OLD.id
      AND (assignment.work_date < NEW.start_date OR assignment.work_date > NEW.end_date)
  );
END;
