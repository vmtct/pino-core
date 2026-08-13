PRAGMA foreign_keys = ON;

CREATE TABLE running_classes (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  operational_name TEXT NOT NULL CHECK (length(trim(operational_name)) BETWEEN 1 AND 200),
  recurrence_rule TEXT NOT NULL CHECK (recurrence_rule LIKE 'FREQ=%' AND length(recurrence_rule) <= 500),
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh' CHECK (timezone='Asia/Ho_Chi_Minh'),
  default_duration_minutes INTEGER NOT NULL CHECK (default_duration_minutes > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','archived')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  running_class_id TEXT REFERENCES running_classes(id) ON DELETE RESTRICT,
  session_type TEXT NOT NULL DEFAULT 'open_studio' CHECK (session_type='open_studio'),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  booking_opens_at TEXT NOT NULL,
  booking_closes_at TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed','cancelled','completed')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (unixepoch(ends_at) > unixepoch(starts_at)),
  CHECK (unixepoch(booking_opens_at) < unixepoch(booking_closes_at)),
  CHECK (unixepoch(booking_closes_at) <= unixepoch(starts_at))
);
CREATE INDEX idx_sessions_public ON sessions(status,session_type,starts_at);
CREATE INDEX idx_sessions_running_class ON sessions(running_class_id,starts_at);

ALTER TABLE lead_public_registrations ADD COLUMN session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT;
ALTER TABLE lead_public_registrations ADD COLUMN registration_status TEXT NOT NULL DEFAULT 'legacy' CHECK (registration_status IN ('legacy','holding','confirmed','attended','expired','rejected','cancelled','no_show'));
ALTER TABLE lead_public_registrations ADD COLUMN canonical_student_id TEXT REFERENCES students(id) ON DELETE RESTRICT;
ALTER TABLE lead_public_registrations ADD COLUMN student_association_type TEXT NOT NULL DEFAULT 'none' CHECK (student_association_type IN ('none','authenticated_parent_selection','attendance_resolution'));
ALTER TABLE lead_public_registrations ADD COLUMN submission_key_hash TEXT CHECK (submission_key_hash IS NULL OR length(submission_key_hash)=64);
ALTER TABLE lead_public_registrations ADD COLUMN submission_fingerprint TEXT CHECK (submission_fingerprint IS NULL OR length(submission_fingerprint)=64);
ALTER TABLE lead_public_registrations ADD COLUMN confirmed_at TEXT;
ALTER TABLE lead_public_registrations ADD COLUMN rejected_at TEXT;
ALTER TABLE lead_public_registrations ADD COLUMN cancelled_at TEXT;
ALTER TABLE lead_public_registrations ADD COLUMN no_show_at TEXT;
ALTER TABLE lead_public_registrations ADD COLUMN attended_at TEXT;
CREATE INDEX idx_public_registrations_session_status ON lead_public_registrations(session_id,registration_status);
CREATE UNIQUE INDEX idx_public_registrations_submission_key ON lead_public_registrations(submission_key_hash) WHERE submission_key_hash IS NOT NULL;
CREATE TRIGGER registration_lifecycle_guard BEFORE UPDATE OF registration_status ON lead_public_registrations
WHEN NOT (
  (OLD.registration_status='holding' AND NEW.registration_status IN ('confirmed','rejected','cancelled','expired')) OR
  (OLD.registration_status='confirmed' AND NEW.registration_status IN ('attended','no_show','cancelled'))
) BEGIN SELECT RAISE(ABORT,'INVALID_REGISTRATION_TRANSITION'); END;

CREATE TABLE capacity_holds (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL CHECK (source_type='public_registration'),
  source_id TEXT NOT NULL REFERENCES lead_public_registrations(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity=1),
  status TEXT NOT NULL CHECK (status IN ('active','confirmed','released')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  confirmed_at TEXT,
  released_at TEXT,
  release_reason TEXT CHECK (release_reason IS NULL OR release_reason IN ('expired_cleanup','rejected','cancelled','session_cancelled','administrative')),
  created_request_id TEXT NOT NULL CHECK (length(created_request_id)=36),
  UNIQUE(source_type,source_id),
  CHECK ((status='active' AND confirmed_at IS NULL AND released_at IS NULL AND release_reason IS NULL) OR
         (status='confirmed' AND confirmed_at IS NOT NULL AND released_at IS NULL AND release_reason IS NULL) OR
         (status='released' AND released_at IS NOT NULL AND release_reason IS NOT NULL))
);
CREATE INDEX idx_capacity_holds_effective ON capacity_holds(session_id,status,expires_at);

CREATE TRIGGER capacity_hold_validate_insert BEFORE INSERT ON capacity_holds BEGIN
  SELECT RAISE(ABORT,'SESSION_NOT_OPEN') WHERE NOT EXISTS (
    SELECT 1 FROM sessions s JOIN lead_public_registrations r ON r.session_id=s.id
    WHERE s.id=NEW.session_id AND r.id=NEW.source_id AND s.status='open'
      AND unixepoch(NEW.created_at) BETWEEN unixepoch(s.booking_opens_at) AND unixepoch(s.booking_closes_at)
      AND unixepoch(NEW.expires_at) <= unixepoch(s.booking_closes_at)
  );
  SELECT RAISE(ABORT,'SESSION_FULL') WHERE NEW.quantity + COALESCE((
    SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=NEW.session_id
      AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch(NEW.created_at)))
    ),0) > (SELECT capacity FROM sessions WHERE id=NEW.session_id);
END;

CREATE TRIGGER capacity_hold_reacquire BEFORE UPDATE OF status ON capacity_holds
WHEN NEW.status='confirmed' AND OLD.status='active' AND unixepoch(OLD.expires_at)<=unixepoch(NEW.confirmed_at)
BEGIN
  SELECT RAISE(ABORT,'SESSION_FULL') WHERE 1 + COALESCE((SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=NEW.session_id AND h.id<>NEW.id
    AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch(NEW.confirmed_at)))),0)
    > (SELECT capacity FROM sessions WHERE id=NEW.session_id);
END;

CREATE TRIGGER session_capacity_floor BEFORE UPDATE OF capacity ON sessions
WHEN NEW.capacity < OLD.capacity BEGIN
  SELECT RAISE(ABORT,'CAPACITY_BELOW_ALLOCATIONS') WHERE NEW.capacity < COALESCE((SELECT SUM(quantity) FROM capacity_holds h WHERE h.session_id=OLD.id
    AND (h.status='confirmed' OR (h.status='active' AND unixepoch(h.expires_at)>unixepoch('now')))),0);
END;

CREATE TABLE attendance_records (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  public_registration_id TEXT NOT NULL UNIQUE REFERENCES lead_public_registrations(id) ON DELETE RESTRICT,
  student_id TEXT REFERENCES students(id) ON DELETE RESTRICT,
  attendance_status TEXT NOT NULL CHECK (attendance_status IN ('attended','no_show')),
  occurred_at TEXT NOT NULL,
  on_premise INTEGER NOT NULL CHECK (on_premise IN (0,1)),
  provenance_type TEXT NOT NULL CHECK (length(provenance_type) BETWEEN 1 AND 64),
  provenance_reference TEXT NOT NULL CHECK (length(provenance_reference) BETWEEN 1 AND 255),
  command_key_hash TEXT NOT NULL UNIQUE CHECK (length(command_key_hash)=64),
  command_fingerprint TEXT NOT NULL CHECK (length(command_fingerprint)=64),
  recorded_at TEXT NOT NULL,
  recorded_request_id TEXT NOT NULL CHECK (length(recorded_request_id)=36),
  UNIQUE(session_id,public_registration_id),
  CHECK (attendance_status!='attended' OR (on_premise=1 AND student_id IS NOT NULL))
);
CREATE INDEX idx_attendance_student ON attendance_records(student_id,occurred_at);
CREATE TRIGGER attendance_session_match BEFORE INSERT ON attendance_records
WHEN NOT EXISTS (SELECT 1 FROM lead_public_registrations r WHERE r.id=NEW.public_registration_id AND r.session_id=NEW.session_id)
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_SESSION_MISMATCH'); END;
CREATE TRIGGER attendance_timing_guard BEFORE INSERT ON attendance_records
WHEN unixepoch(NEW.occurred_at) < (SELECT unixepoch(starts_at) FROM sessions WHERE id=NEW.session_id)
BEGIN SELECT RAISE(ABORT,'ATTENDANCE_BEFORE_SESSION_START'); END;
CREATE TRIGGER attendance_immutable_update BEFORE UPDATE ON attendance_records BEGIN SELECT RAISE(ABORT,'attendance_records rows are immutable'); END;
CREATE TRIGGER attendance_immutable_delete BEFORE DELETE ON attendance_records BEGIN SELECT RAISE(ABORT,'attendance_records rows are immutable'); END;

CREATE TABLE command_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  command_scope TEXT NOT NULL CHECK (length(command_scope) BETWEEN 1 AND 64),
  idempotency_key_hash TEXT NOT NULL CHECK (length(idempotency_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64),
  subject_id TEXT NOT NULL CHECK (length(subject_id)=36),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  completed_at TEXT NOT NULL,
  UNIQUE(command_scope,idempotency_key_hash)
);
CREATE UNIQUE INDEX idx_command_receipts_one_subject_command ON command_receipts(command_scope,subject_id);
CREATE TRIGGER command_receipt_registration_state BEFORE INSERT ON command_receipts
WHEN NEW.command_scope LIKE 'registration.%' AND NOT EXISTS (
  SELECT 1 FROM lead_public_registrations r WHERE r.id=NEW.subject_id AND (
    (NEW.command_scope='registration.confirm' AND r.registration_status='confirmed') OR
    (NEW.command_scope='registration.reject' AND r.registration_status='rejected') OR
    (NEW.command_scope='registration.cancel' AND r.registration_status='cancelled')
  )
) BEGIN SELECT RAISE(ABORT,'INVALID_REGISTRATION_TRANSITION'); END;

DROP TRIGGER identity_promotions_require_claim;
CREATE TRIGGER identity_promotions_require_claim BEFORE INSERT ON identity_promotions
WHEN NOT EXISTS (SELECT 1 FROM lead_public_registrations WHERE id=NEW.public_registration_id AND promotion_claim_id=NEW.id
  AND registration_status='confirmed' AND NOT EXISTS (SELECT 1 FROM identity_promotions p WHERE p.public_registration_id=NEW.public_registration_id))
BEGIN SELECT RAISE(ABORT,'registration is not claimed for this promotion'); END;
CREATE TRIGGER identity_promotions_guardian_match BEFORE INSERT ON identity_promotions
WHEN NOT EXISTS (SELECT 1 FROM guardian_relationships g WHERE g.id=NEW.guardian_relationship_id AND g.parent_id=NEW.parent_id AND g.student_id=NEW.student_id AND g.revoked_at IS NULL)
BEGIN SELECT RAISE(ABORT,'GUARDIAN_MISMATCH'); END;
