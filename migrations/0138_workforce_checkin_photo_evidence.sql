-- PAP-869/872: private Check-in evidence, independently purgeable from immutable salary/timekeeping.
-- Every image remains private in STAFF_DOCUMENTS R2. D1 stores only metadata.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_checkin_photo_evidence (
  id TEXT PRIMARY KEY NOT NULL,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  assignment_id TEXT NOT NULL REFERENCES workforce_shift_assignments(id) ON DELETE RESTRICT,
  timekeeping_session_id TEXT UNIQUE REFERENCES workforce_timekeeping_sessions(id) ON DELETE RESTRICT,
  client_upload_key TEXT NOT NULL CHECK(length(client_upload_key) BETWEEN 16 AND 128),
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK(mime_type IN ('image/jpeg','image/webp')),
  byte_size INTEGER NOT NULL CHECK(byte_size BETWEEN 128 AND 358400),
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  captured_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  bound_at TEXT,
  delete_after TEXT,
  deleted_at TEXT,
  status TEXT NOT NULL CHECK(status IN ('STAGED','BOUND','DELETE_PENDING','DELETED')),
  CHECK (
    (status='STAGED' AND timekeeping_session_id IS NULL AND bound_at IS NULL AND delete_after IS NULL AND deleted_at IS NULL)
    OR
    (status='BOUND' AND timekeeping_session_id IS NOT NULL AND bound_at IS NOT NULL AND deleted_at IS NULL)
    OR
    (status='DELETE_PENDING' AND deleted_at IS NULL)
    OR
    (status='DELETED' AND deleted_at IS NOT NULL)
  ),
  UNIQUE(staff_member_id,client_upload_key)
);
CREATE INDEX idx_workforce_photo_staff_center ON workforce_checkin_photo_evidence(center_id,staff_member_id,captured_at);
CREATE INDEX idx_workforce_photo_retention ON workforce_checkin_photo_evidence(status,delete_after);
CREATE INDEX idx_workforce_photo_orphan ON workforce_checkin_photo_evidence(status,expires_at);

ALTER TABLE workforce_timekeeping_sessions ADD COLUMN checkin_photo_id TEXT REFERENCES workforce_checkin_photo_evidence(id);

-- A timekeeping check-in and its photo receipt must commit together, never independently.
CREATE TRIGGER workforce_checkin_photo_validate BEFORE INSERT ON workforce_timekeeping_sessions
WHEN NEW.checkin_photo_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_CHECKIN_PHOTO_INVALID')
  WHERE NOT EXISTS(
    SELECT 1 FROM workforce_checkin_photo_evidence e
    WHERE e.id=NEW.checkin_photo_id AND e.staff_member_id=NEW.staff_member_id
      AND e.center_id=NEW.center_id AND e.assignment_id=NEW.assignment_id
      AND e.status='STAGED' AND e.timekeeping_session_id IS NULL
      AND e.expires_at>NEW.check_in_at
  );
END;

CREATE TRIGGER workforce_checkin_photo_bind AFTER INSERT ON workforce_timekeeping_sessions
WHEN NEW.checkin_photo_id IS NOT NULL
BEGIN
  UPDATE workforce_checkin_photo_evidence
  SET status='BOUND',timekeeping_session_id=NEW.id,bound_at=NEW.check_in_at
  WHERE id=NEW.checkin_photo_id AND status='STAGED' AND timekeeping_session_id IS NULL;
END;

-- Per-staff settlement is the ONLY 15-day retention start; PAID is unrelated.
CREATE TRIGGER workforce_checkin_photo_retention_on_finalize
AFTER INSERT ON payroll_staff_settlements
BEGIN
  UPDATE workforce_checkin_photo_evidence
  SET delete_after=strftime('%Y-%m-%dT%H:%M:%fZ',NEW.finalized_at,'+15 days')
  WHERE status='BOUND' AND center_id=NEW.center_id AND staff_member_id=NEW.staff_member_id
    AND timekeeping_session_id IN (
      SELECT id FROM workforce_timekeeping_sessions
      WHERE center_id=NEW.center_id AND staff_member_id=NEW.staff_member_id
      AND work_date BETWEEN NEW.period_start_date AND NEW.period_end_date
    );
END;

-- If a bound session is recorded after an already-finalized period (e.g. migration recovery),
-- derive the same deadline rather than retaining the image forever.
CREATE TRIGGER workforce_checkin_photo_backfill_deadline
AFTER UPDATE OF status ON workforce_checkin_photo_evidence
WHEN NEW.status='BOUND' AND NEW.timekeeping_session_id IS NOT NULL
BEGIN
  UPDATE workforce_checkin_photo_evidence
  SET delete_after=(
    SELECT strftime('%Y-%m-%dT%H:%M:%fZ',s.finalized_at,'+15 days')
    FROM payroll_staff_settlements s
    JOIN workforce_timekeeping_sessions t ON t.id=NEW.timekeeping_session_id
    WHERE s.center_id=NEW.center_id AND s.staff_member_id=NEW.staff_member_id
      AND t.work_date BETWEEN s.period_start_date AND s.period_end_date
    ORDER BY s.finalized_at DESC LIMIT 1
  )
  WHERE id=NEW.id AND delete_after IS NULL AND EXISTS(
    SELECT 1 FROM payroll_staff_settlements s
    JOIN workforce_timekeeping_sessions t ON t.id=NEW.timekeeping_session_id
    WHERE s.center_id=NEW.center_id AND s.staff_member_id=NEW.staff_member_id
      AND t.work_date BETWEEN s.period_start_date AND s.period_end_date
  );
END;

-- Check-in evidence is immutable after insert, even during manager checkout correction.
CREATE TRIGGER workforce_timekeeping_photo_no_change
BEFORE UPDATE OF checkin_photo_id ON workforce_timekeeping_sessions
WHEN NEW.checkin_photo_id IS NOT OLD.checkin_photo_id
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_CHECKIN_PHOTO_IMMUTABLE');
END;
