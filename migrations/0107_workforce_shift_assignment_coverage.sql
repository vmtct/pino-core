ALTER TABLE workforce_shift_assignments ADD COLUMN coverage_mode TEXT NOT NULL DEFAULT 'FULL_SHIFT'
  CHECK (coverage_mode IN ('FULL_SHIFT','CLASSROOM_TIME','CUSTOM_RANGE'));
ALTER TABLE workforce_shift_assignments ADD COLUMN effective_start_local TEXT;
ALTER TABLE workforce_shift_assignments ADD COLUMN effective_end_local TEXT;
ALTER TABLE workforce_shift_assignments ADD COLUMN coverage_source_json TEXT;
ALTER TABLE workforce_shift_assignments ADD COLUMN coverage_decided_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
ALTER TABLE workforce_shift_assignments ADD COLUMN coverage_decided_at TEXT;

-- Preserve the semantic meaning of historical teaching-session assignments.
-- Migration 0013 makes assignments cancel-only before this column existed, so suspend
-- that lifecycle trigger only for this schema backfill and restore it immediately after.
DROP TRIGGER workforce_shift_assignment_cancel_only;

UPDATE workforce_shift_assignments
SET coverage_mode='CLASSROOM_TIME'
WHERE time_basis='TEACHING_SESSIONS';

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

CREATE TRIGGER workforce_shift_coverage_insert_guard
BEFORE INSERT ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_RANGE_PAIR_REQUIRED')
  WHERE (NEW.effective_start_local IS NULL) <> (NEW.effective_end_local IS NULL);
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_RANGE_INVALID')
  WHERE NEW.effective_start_local IS NOT NULL AND NEW.effective_end_local <= NEW.effective_start_local;
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_SOURCE_INVALID')
  WHERE NEW.coverage_source_json IS NOT NULL AND json_valid(NEW.coverage_source_json)=0;
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_DATE_INVALID')
  WHERE NEW.effective_start_local IS NOT NULL
    AND (substr(NEW.effective_start_local,1,10)<>NEW.work_date OR substr(NEW.effective_end_local,1,10)<>NEW.work_date);
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_OUTSIDE_TEMPLATE')
  WHERE NEW.effective_start_local IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workforce_shift_templates t
    WHERE t.id=NEW.shift_template_id
      AND substr(NEW.effective_start_local,12,5)>=t.start_local_time
      AND substr(NEW.effective_end_local,12,5)<=t.end_local_time
  );
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_DECISION_REQUIRED')
  WHERE NEW.coverage_decided_by_user_id IS NULL
    OR NEW.coverage_decided_at IS NULL
    OR NEW.coverage_decided_by_user_id<>NEW.assigned_by_user_id
    OR NEW.coverage_decided_at<>NEW.assigned_at;
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_MODE_TIME_BASIS_INVALID')
  WHERE NEW.time_basis='TEACHING_SESSIONS' AND NEW.coverage_mode<>'CLASSROOM_TIME';
  SELECT RAISE(ABORT,'WORKFORCE_FULL_SHIFT_COVERAGE_INVALID')
  WHERE NEW.coverage_mode='FULL_SHIFT' AND (
    NEW.time_basis<>'SHIFT_TEMPLATE'
    OR NEW.effective_start_local IS NULL
    OR NEW.coverage_source_json IS NULL
    OR json_extract(NEW.coverage_source_json,'$.sourceType')<>'SHIFT_TEMPLATE'
    OR json_extract(NEW.coverage_source_json,'$.shiftTemplateId')<>NEW.shift_template_id
    OR NOT EXISTS (
      SELECT 1 FROM workforce_shift_templates t
      WHERE t.id=NEW.shift_template_id
        AND NEW.effective_start_local=NEW.work_date||'T'||t.start_local_time
        AND NEW.effective_end_local=NEW.work_date||'T'||t.end_local_time
    )
  );
  SELECT RAISE(ABORT,'WORKFORCE_CUSTOM_COVERAGE_INVALID')
  WHERE NEW.coverage_mode='CUSTOM_RANGE' AND (
    NEW.time_basis<>'SHIFT_TEMPLATE'
    OR NEW.effective_start_local IS NULL
    OR NEW.coverage_source_json IS NULL
    OR json_extract(NEW.coverage_source_json,'$.sourceType')<>'MANAGER_CUSTOM'
  );
  SELECT RAISE(ABORT,'WORKFORCE_CLASSROOM_COVERAGE_INVALID')
  WHERE NEW.coverage_mode='CLASSROOM_TIME' AND (
    NEW.coverage_source_json IS NULL
    OR COALESCE(json_array_length(NEW.coverage_source_json,'$.sessionIds'),0)<1
    OR (
      NEW.time_basis='SHIFT_TEMPLATE' AND (
        NEW.effective_start_local IS NULL
        OR json_extract(NEW.coverage_source_json,'$.sourceType')<>'SESSION_SET'
      )
    )
    OR (
      NEW.time_basis='TEACHING_SESSIONS' AND (
        NEW.effective_start_local IS NOT NULL
        OR NEW.effective_end_local IS NOT NULL
        OR json_extract(NEW.coverage_source_json,'$.sourceType')<>'LEGACY_TEACHING_SESSIONS'
      )
    )
  );
END;

CREATE TRIGGER workforce_shift_coverage_immutable
BEFORE UPDATE OF coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_IMMUTABLE');
END;
