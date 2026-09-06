-- WFM-TIME-BO/F2 append-only manager correction authority.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_timekeeping_corrections (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  timekeeping_session_id TEXT NOT NULL REFERENCES workforce_timekeeping_sessions(id) ON DELETE RESTRICT,
  correction_type TEXT NOT NULL CHECK(correction_type IN ('CHECK_IN_AT','CHECK_OUT_AT','MISSED_CHECKOUT')),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 500),
  original_facts_json TEXT NOT NULL CHECK(json_valid(original_facts_json)),
  corrected_check_in_at TEXT NOT NULL,
  corrected_check_out_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  supersedes_correction_id TEXT REFERENCES workforce_timekeeping_corrections(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK(corrected_check_out_at > corrected_check_in_at),
  CHECK(supersedes_correction_id IS NULL OR supersedes_correction_id <> id)
);

CREATE INDEX idx_workforce_timekeeping_correction_session
  ON workforce_timekeeping_corrections(timekeeping_session_id,created_at DESC,id DESC);
CREATE UNIQUE INDEX idx_workforce_timekeeping_correction_root
  ON workforce_timekeeping_corrections(timekeeping_session_id)
  WHERE supersedes_correction_id IS NULL;
CREATE UNIQUE INDEX idx_workforce_timekeeping_correction_successor
  ON workforce_timekeeping_corrections(supersedes_correction_id)
  WHERE supersedes_correction_id IS NOT NULL;

CREATE TRIGGER workforce_timekeeping_correction_insert_guard
BEFORE INSERT ON workforce_timekeeping_corrections
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_TIMEKEEPING_CORRECTION_SESSION_INVALID')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_timekeeping_sessions s
    WHERE s.id=NEW.timekeeping_session_id
      AND s.status='CLOSED'
      AND s.check_out_at IS NOT NULL
      AND json_extract(NEW.original_facts_json,'$.checkInAt')=s.check_in_at
      AND json_extract(NEW.original_facts_json,'$.checkOutAt')=s.check_out_at
      AND COALESCE(json_extract(NEW.original_facts_json,'$.assignmentId'),'')=COALESCE(s.assignment_id,'')
      AND json_extract(NEW.original_facts_json,'$.workDate')=s.work_date
  );
  SELECT RAISE(ABORT,'WORKFORCE_TIMEKEEPING_CORRECTION_LINEAGE_INVALID')
  WHERE (NEW.supersedes_correction_id IS NULL AND EXISTS (
      SELECT 1 FROM workforce_timekeeping_corrections c WHERE c.timekeeping_session_id=NEW.timekeeping_session_id
    ))
    OR (NEW.supersedes_correction_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM workforce_timekeeping_corrections c
      WHERE c.id=NEW.supersedes_correction_id
        AND c.timekeeping_session_id=NEW.timekeeping_session_id
        AND NOT EXISTS (SELECT 1 FROM workforce_timekeeping_corrections n WHERE n.supersedes_correction_id=c.id)
    ));
END;

CREATE TRIGGER workforce_timekeeping_correction_immutable_update
BEFORE UPDATE ON workforce_timekeeping_corrections
BEGIN SELECT RAISE(ABORT,'workforce_timekeeping_corrections rows are append-only'); END;

CREATE TRIGGER workforce_timekeeping_correction_immutable_delete
BEFORE DELETE ON workforce_timekeeping_corrections
BEGIN SELECT RAISE(ABORT,'workforce_timekeeping_corrections rows are append-only'); END;
