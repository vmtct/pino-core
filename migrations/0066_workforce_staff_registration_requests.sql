PRAGMA foreign_keys = ON;

CREATE TABLE workforce_staff_registration_requests (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  display_label TEXT NOT NULL CHECK (length(trim(display_label)) BETWEEN 1 AND 160),
  email_normalized TEXT NOT NULL CHECK (length(trim(email_normalized)) BETWEEN 3 AND 320 AND lower(email_normalized)=email_normalized),
  mobile TEXT NOT NULL CHECK (length(trim(mobile)) BETWEEN 1 AND 64),
  pii_ciphertext TEXT NOT NULL CHECK (length(pii_ciphertext) > 32),
  pii_key_version INTEGER NOT NULL DEFAULT 1 CHECK (pii_key_version=1),
  government_id_last4 TEXT NOT NULL CHECK (length(government_id_last4)=4),
  bank_account_last4 TEXT NOT NULL CHECK (length(bank_account_last4) BETWEEN 2 AND 4),
  pending_email_key TEXT UNIQUE,
  submitted_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  approved_staff_member_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  approved_access_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR length(trim(rejection_reason)) BETWEEN 1 AND 500),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (
    (status='PENDING' AND pending_email_key=email_normalized AND reviewed_at IS NULL AND reviewed_by_user_id IS NULL
      AND approved_staff_member_id IS NULL AND approved_access_user_id IS NULL AND rejection_reason IS NULL)
    OR (status='APPROVED' AND pending_email_key IS NULL AND reviewed_at IS NOT NULL AND reviewed_by_user_id IS NOT NULL
      AND approved_staff_member_id IS NOT NULL AND approved_access_user_id IS NOT NULL AND rejection_reason IS NULL)
    OR (status='REJECTED' AND pending_email_key IS NULL AND reviewed_at IS NOT NULL AND reviewed_by_user_id IS NOT NULL
      AND approved_staff_member_id IS NULL AND approved_access_user_id IS NULL AND rejection_reason IS NOT NULL)
  )
);
CREATE INDEX idx_workforce_staff_registration_pending
  ON workforce_staff_registration_requests (status, submitted_at, id);

CREATE TABLE workforce_staff_registration_documents (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  registration_request_id TEXT NOT NULL REFERENCES workforce_staff_registration_requests(id) ON DELETE RESTRICT,
  document_kind TEXT NOT NULL CHECK (document_kind='government_id'),
  side TEXT NOT NULL CHECK (side IN ('front','back')),
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  sha256 TEXT NOT NULL CHECK (length(sha256)=64 AND lower(sha256)=sha256),
  etag TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(registration_request_id, side)
);

CREATE TABLE workforce_staff_registration_review_commands (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  registration_request_id TEXT NOT NULL UNIQUE REFERENCES workforce_staff_registration_requests(id) ON DELETE RESTRICT,
  command_type TEXT NOT NULL CHECK (command_type IN ('APPROVE','REJECT')),
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK (length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_workforce_staff_registration_review_actor
  ON workforce_staff_registration_review_commands (created_by_user_id, created_at);

CREATE TABLE workforce_staff_registration_intake_settings (
  singleton_key TEXT PRIMARY KEY NOT NULL CHECK (singleton_key='staff_registration_intake'),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version >= 1)
);

CREATE TABLE workforce_staff_registration_upload_reservations (
  registration_request_id TEXT PRIMARY KEY NOT NULL CHECK (length(registration_request_id)=36 AND lower(registration_request_id)=registration_request_id AND substr(registration_request_id,15,1)='7'),
  status TEXT NOT NULL CHECK (status IN ('UPLOADING','FINALIZED','ABORTED','CLEANUP_REQUIRED')),
  intake_settings_version INTEGER NOT NULL CHECK (intake_settings_version >= 1),
  front_object_key TEXT NOT NULL UNIQUE CHECK (length(trim(front_object_key)) > 0),
  back_object_key TEXT NOT NULL UNIQUE CHECK (length(trim(back_object_key)) > 0 AND back_object_key <> front_object_key),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finalized_at TEXT,
  CHECK ((status='FINALIZED' AND finalized_at IS NOT NULL) OR (status<>'FINALIZED' AND finalized_at IS NULL))
);
CREATE INDEX idx_workforce_staff_registration_upload_cleanup
  ON workforce_staff_registration_upload_reservations (status, updated_at, registration_request_id);

-- No seed row by design: absence means intake is OFF (fail closed).
