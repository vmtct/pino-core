ALTER TABLE workforce_shift_assignments ADD COLUMN coverage_mode TEXT NOT NULL DEFAULT 'FULL_SHIFT'
  CHECK (coverage_mode IN ('FULL_SHIFT','CLASSROOM_TIME','CUSTOM_RANGE'));
ALTER TABLE workforce_shift_assignments ADD COLUMN effective_start_local TEXT;
ALTER TABLE workforce_shift_assignments ADD COLUMN effective_end_local TEXT;
ALTER TABLE workforce_shift_assignments ADD COLUMN coverage_source_json TEXT;
ALTER TABLE workforce_shift_assignments ADD COLUMN coverage_decided_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
ALTER TABLE workforce_shift_assignments ADD COLUMN coverage_decided_at TEXT;

-- Preserve the semantic meaning of historical teaching-session assignments.
-- Their effective window remains dynamically projected from immutable Session truth.
UPDATE workforce_shift_assignments
SET coverage_mode='CLASSROOM_TIME'
WHERE time_basis='TEACHING_SESSIONS';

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
  SELECT RAISE(ABORT,'WORKFORCE_CUSTOM_COVERAGE_DECISION_REQUIRED')
  WHERE NEW.coverage_mode='CUSTOM_RANGE'
    AND (NEW.effective_start_local IS NULL OR NEW.coverage_source_json IS NULL OR NEW.coverage_decided_by_user_id IS NULL OR NEW.coverage_decided_at IS NULL);
  SELECT RAISE(ABORT,'WORKFORCE_CLASSROOM_COVERAGE_DECISION_REQUIRED')
  WHERE NEW.coverage_mode='CLASSROOM_TIME' AND NEW.time_basis<>'TEACHING_SESSIONS'
    AND (NEW.effective_start_local IS NULL OR NEW.coverage_source_json IS NULL OR NEW.coverage_decided_by_user_id IS NULL OR NEW.coverage_decided_at IS NULL);
END;

CREATE TRIGGER workforce_shift_coverage_immutable
BEFORE UPDATE OF coverage_mode,effective_start_local,effective_end_local,coverage_source_json,coverage_decided_by_user_id,coverage_decided_at ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_IMMUTABLE');
END;
