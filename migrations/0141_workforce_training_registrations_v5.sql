-- PAP-849: Training Register V5 staff self-registration and cancellation.
-- Stacked onto PAP-848 metadata catalog; source data and compensation are not modified.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_training_registrations_v5 (
  id TEXT PRIMARY KEY NOT NULL,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  module_id TEXT NOT NULL REFERENCES workforce_training_catalog_v5(module_id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'REQUESTED'
    CHECK(status IN ('REQUESTED','ACCEPTED','IN_TRAINING','COMPLETED','CANCELLED')),
  requested_at TEXT NOT NULL,
  requested_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  cancelled_at TEXT,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  completed_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
  mutation_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status='CANCELLED' OR cancelled_at IS NULL),
  CHECK (status<>'CANCELLED' OR (cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL)),
  CHECK (status='COMPLETED' OR completed_at IS NULL)
);

-- Only a single active request per Staff and Training. Canceled registrations
-- remain as audit/history and do not block a new request, after eligibility recheck.
CREATE UNIQUE INDEX idx_workforce_training_v5_one_active
 ON workforce_training_registrations_v5(staff_member_id,module_id)
 WHERE status != 'CANCELLED';
CREATE INDEX idx_workforce_training_v5_staff
 ON workforce_training_registrations_v5(staff_member_id,requested_at DESC,id DESC);
CREATE INDEX idx_workforce_training_v5_bo
 ON workforce_training_registrations_v5(module_id,status,requested_at DESC,id DESC);

CREATE TABLE workforce_training_v5_registration_replay (
  idempotency_key_hash TEXT PRIMARY KEY CHECK(length(idempotency_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  action TEXT NOT NULL CHECK(action IN ('REGISTER','CANCEL')),
  registration_id TEXT NOT NULL REFERENCES workforce_training_registrations_v5(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);

-- Completion/reversal and registration deletion are intentionally reserved for
-- PAP-850. No F0 qualification or payroll table is written by this migration.
