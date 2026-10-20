-- PAP-814: Session-free Booking *request* truth only.
-- Approval/capacity, actual Attendance, Diary, fees and consumption are separate.
PRAGMA foreign_keys=ON;

CREATE TABLE classroom_booking_requests (
  id TEXT PRIMARY KEY NOT NULL,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  target_running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  target_local_date TEXT NOT NULL,
  source_running_class_id TEXT REFERENCES running_classes(id) ON DELETE RESTRICT,
  source_local_date TEXT,
  booking_basis TEXT NOT NULL CHECK (booking_basis IN
    ('MAKE_UP','PAID_EXTRA','OCCURRENCE_SWAP','AUTHORIZED_EXCEPTION')),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 500),
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status='REQUESTED'),
  requested_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  requested_at TEXT NOT NULL,
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK(length(idempotency_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  CHECK ((source_running_class_id IS NULL)=(source_local_date IS NULL)),
  CHECK ((booking_basis='OCCURRENCE_SWAP')=(source_running_class_id IS NOT NULL)),
  CHECK (source_running_class_id IS NULL OR
    source_running_class_id<>target_running_class_id OR
    source_local_date<>target_local_date)
);
CREATE UNIQUE INDEX idx_classroom_booking_request_pending
  ON classroom_booking_requests(student_profile_id,target_running_class_id,target_local_date)
  WHERE status='REQUESTED';
CREATE INDEX idx_classroom_booking_request_day
  ON classroom_booking_requests(center_id,target_local_date,target_running_class_id);
CREATE TRIGGER classroom_booking_request_context BEFORE INSERT
ON classroom_booking_requests
WHEN NOT EXISTS (
    SELECT 1 FROM running_classes rc JOIN learning_spaces ls ON ls.id=rc.learning_space_id
    JOIN student_profiles sp ON sp.id=NEW.student_profile_id
    WHERE rc.id=NEW.target_running_class_id AND rc.center_id=NEW.center_id
      AND rc.status='ACTIVE' AND ls.status='ACTIVE' AND sp.status='ACTIVE'
      AND rc.weekday_iso=CASE CAST(strftime('%w',NEW.target_local_date) AS INTEGER)
          WHEN 0 THEN 7 ELSE CAST(strftime('%w',NEW.target_local_date) AS INTEGER) END
  )
  OR EXISTS (
    SELECT 1 FROM calendar_exclusions c
    JOIN running_classes rc ON rc.id=NEW.target_running_class_id
    WHERE c.center_id=NEW.center_id
      AND c.starts_on_local_date<=NEW.target_local_date AND NEW.target_local_date<c.ends_before_local_date
      AND c.created_at<=NEW.requested_at AND (c.archived_at IS NULL OR c.archived_at>NEW.requested_at)
      AND (c.scope_type='HOUSE'
       OR (c.scope_type='PATH' AND c.path_program_id=rc.path_program_id)
       OR (c.scope_type='RUNNING_CLASS' AND c.running_class_id=rc.id))
  )
  OR (NEW.source_running_class_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM running_classes src JOIN learning_spaces s ON s.id=src.learning_space_id
    JOIN running_classes dst ON dst.id=NEW.target_running_class_id
    WHERE src.id=NEW.source_running_class_id AND src.center_id=NEW.center_id
      AND src.path_program_id=dst.path_program_id AND src.status='ACTIVE' AND s.status='ACTIVE'
      AND src.weekday_iso=CASE CAST(strftime('%w',NEW.source_local_date) AS INTEGER)
          WHEN 0 THEN 7 ELSE CAST(strftime('%w',NEW.source_local_date) AS INTEGER) END
  ))
  OR (NEW.source_running_class_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM calendar_exclusions c JOIN running_classes rc ON rc.id=NEW.source_running_class_id
    WHERE c.center_id=NEW.center_id
      AND c.starts_on_local_date<=NEW.source_local_date AND NEW.source_local_date<c.ends_before_local_date
      AND c.created_at<=NEW.requested_at AND (c.archived_at IS NULL OR c.archived_at>NEW.requested_at)
      AND (c.scope_type='HOUSE'
       OR (c.scope_type='PATH' AND c.path_program_id=rc.path_program_id)
       OR (c.scope_type='RUNNING_CLASS' AND c.running_class_id=rc.id))
  ))
BEGIN SELECT RAISE(ABORT,'CLASSROOM_BOOKING_REQUEST_INVALID_CONTEXT'); END;
CREATE TRIGGER classroom_booking_request_no_update BEFORE UPDATE ON classroom_booking_requests
BEGIN SELECT RAISE(ABORT,'CLASSROOM_BOOKING_REQUEST_IMMUTABLE'); END;
CREATE TRIGGER classroom_booking_request_no_delete BEFORE DELETE ON classroom_booking_requests
BEGIN SELECT RAISE(ABORT,'CLASSROOM_BOOKING_REQUEST_IMMUTABLE'); END;
