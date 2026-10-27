-- 0143: Relax staff registration personal/payroll fields at D1 boundary.
-- FE remains responsible for requiredness. No credential/role constraints relaxed.
-- Preserve IDs, statuses, password verifiers, review receipts and links.
-- SQLite FK checks are deferred for the atomic table rebuild.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE workforce_staff_registration_requests_pii_optional (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  display_label TEXT NOT NULL CHECK (length(trim(display_label)) BETWEEN 1 AND 160),
  email_normalized TEXT NOT NULL CHECK (length(trim(email_normalized)) BETWEEN 3 AND 320 AND lower(email_normalized)=email_normalized),
  mobile TEXT CHECK (mobile IS NULL OR length(trim(mobile)) BETWEEN 1 AND 64),
  pii_ciphertext TEXT CHECK (pii_ciphertext IS NULL OR length(pii_ciphertext) > 32),
  pii_key_version INTEGER NOT NULL DEFAULT 1 CHECK (pii_key_version=1),
  government_id_last4 TEXT CHECK (government_id_last4 IS NULL OR length(government_id_last4)=4),
  bank_account_last4 TEXT CHECK (bank_account_last4 IS NULL OR length(bank_account_last4) BETWEEN 2 AND 4),
  pending_email_key TEXT UNIQUE,
  submitted_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  approved_staff_member_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  approved_access_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR length(trim(rejection_reason)) BETWEEN 1 AND 500),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  password_hash TEXT CHECK (password_hash IS NULL OR length(password_hash)>=43),
  password_salt TEXT CHECK (password_salt IS NULL OR length(password_salt)>=22),
  password_kdf TEXT CHECK (password_kdf IS NULL OR password_kdf='PBKDF2_SHA256'),
  password_iterations INTEGER CHECK (password_iterations IS NULL OR password_iterations>=100000),
  password_pepper_version INTEGER CHECK (password_pepper_version IS NULL OR password_pepper_version=1),
  CHECK (
    (status='PENDING' AND pending_email_key=email_normalized AND reviewed_at IS NULL AND reviewed_by_user_id IS NULL
      AND approved_staff_member_id IS NULL AND approved_access_user_id IS NULL AND rejection_reason IS NULL)
    OR (status='APPROVED' AND pending_email_key IS NULL AND reviewed_at IS NOT NULL AND reviewed_by_user_id IS NOT NULL
      AND approved_staff_member_id IS NOT NULL AND approved_access_user_id IS NOT NULL AND rejection_reason IS NULL)
    OR (status='REJECTED' AND pending_email_key IS NULL AND reviewed_at IS NOT NULL AND reviewed_by_user_id IS NOT NULL
      AND approved_staff_member_id IS NULL AND approved_access_user_id IS NULL AND rejection_reason IS NOT NULL)
  )
);

INSERT INTO workforce_staff_registration_requests_pii_optional(id,status,display_label,email_normalized,mobile,pii_ciphertext,pii_key_version,government_id_last4,bank_account_last4,pending_email_key,submitted_at,reviewed_at,reviewed_by_user_id,approved_staff_member_id,approved_access_user_id,rejection_reason,version,password_hash,password_salt,password_kdf,password_iterations,password_pepper_version)
SELECT id,status,display_label,email_normalized,mobile,pii_ciphertext,pii_key_version,government_id_last4,bank_account_last4,pending_email_key,submitted_at,reviewed_at,reviewed_by_user_id,approved_staff_member_id,approved_access_user_id,rejection_reason,version,password_hash,password_salt,password_kdf,password_iterations,password_pepper_version FROM workforce_staff_registration_requests;

-- Rehome the two child tables first. Their ON DELETE RESTRICT constraints
-- cannot be relaxed by defer_foreign_keys alone during DROP of the old parent.
CREATE TABLE workforce_staff_registration_documents_pii_optional (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  registration_request_id TEXT NOT NULL REFERENCES workforce_staff_registration_requests_pii_optional(id) ON DELETE RESTRICT,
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
INSERT INTO workforce_staff_registration_documents_pii_optional
 SELECT * FROM workforce_staff_registration_documents;

CREATE TABLE workforce_staff_registration_review_commands_pii_optional (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  registration_request_id TEXT NOT NULL UNIQUE REFERENCES workforce_staff_registration_requests_pii_optional(id) ON DELETE RESTRICT,
  command_type TEXT NOT NULL CHECK (command_type IN ('APPROVE','REJECT')),
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK (length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO workforce_staff_registration_review_commands_pii_optional
 SELECT * FROM workforce_staff_registration_review_commands;

-- No inbound foreign keys target the two child tables.
DROP TABLE workforce_staff_registration_documents;
DROP TABLE workforce_staff_registration_review_commands;
DROP TABLE workforce_staff_registration_requests;
ALTER TABLE workforce_staff_registration_requests_pii_optional RENAME TO workforce_staff_registration_requests;
ALTER TABLE workforce_staff_registration_documents_pii_optional RENAME TO workforce_staff_registration_documents;
ALTER TABLE workforce_staff_registration_review_commands_pii_optional RENAME TO workforce_staff_registration_review_commands;

CREATE INDEX idx_workforce_staff_registration_pending ON workforce_staff_registration_requests(status,submitted_at,id);
CREATE INDEX idx_workforce_staff_registration_review_actor ON workforce_staff_registration_review_commands(created_by_user_id,created_at);
PRAGMA foreign_key_check;
