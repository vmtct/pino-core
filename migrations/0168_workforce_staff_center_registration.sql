-- PAP-1406 / PAP-1409 / PAP-220. Center-scoped, Staff-only onboarding.
-- Predecessor 0167_bill_draft_issue_price_authority.sql (SHA256
-- 1ff6eedd6afb76ed0e9e296c46de2140207d649441560a36a4f62a25808fd80c).
-- Additive: existing global 0066/0143 intake remains immutable. Its APPROVED
-- constraint requires Access, so it is NEVER the Staff-only approval writer.
-- No live D1 or Production mutation is authorized by this SQL alone.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_staff_center_registration_links (
  center_id TEXT PRIMARY KEY NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  token_sha256 TEXT NOT NULL UNIQUE
    CHECK (length(token_sha256)=64 AND lower(token_sha256)=token_sha256
      AND token_sha256 NOT GLOB '*[^0-9a-f]*'),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>=1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT
);

-- Link state mutation and audit must be one atomic Founder-only Core command.
CREATE TABLE workforce_staff_center_registration_link_events (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES workforce_staff_center_registration_links(center_id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  previous_enabled INTEGER NOT NULL CHECK (previous_enabled IN (0,1)),
  next_enabled INTEGER NOT NULL CHECK (next_enabled IN (0,1)),
  resulting_version INTEGER NOT NULL CHECK (resulting_version>=1),
  idempotency_key_hash TEXT NOT NULL UNIQUE
    CHECK (length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  changed_at TEXT NOT NULL,
  UNIQUE (center_id, resulting_version)
);
CREATE INDEX idx_workforce_staff_center_link_audit
  ON workforce_staff_center_registration_link_events(center_id, changed_at, id);

-- These are applications, NOT duplicate Staff identities or Access accounts.
-- Center is resolved only by matching the opaque public token to the Core link.
-- Nullable PII follows PAP-1061; ciphertext and R2 document objects stay private.
CREATE TABLE workforce_staff_center_registration_requests (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES workforce_staff_center_registration_links(center_id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  display_label TEXT NOT NULL CHECK (length(trim(display_label)) BETWEEN 1 AND 160),
  email_normalized TEXT NOT NULL
    CHECK (length(trim(email_normalized)) BETWEEN 3 AND 320
      AND lower(email_normalized)=email_normalized),
  mobile TEXT CHECK (mobile IS NULL OR length(trim(mobile)) BETWEEN 1 AND 64),
  pii_ciphertext TEXT CHECK (pii_ciphertext IS NULL OR length(pii_ciphertext)>32),
  pii_key_version INTEGER NOT NULL DEFAULT 1 CHECK (pii_key_version=1),
  government_id_last4 TEXT CHECK (government_id_last4 IS NULL OR length(government_id_last4)=4),
  bank_account_last4 TEXT CHECK (bank_account_last4 IS NULL OR length(bank_account_last4) BETWEEN 2 AND 4),
  consent_policy_version TEXT NOT NULL CHECK (length(trim(consent_policy_version)) BETWEEN 1 AND 64),
  consented_at TEXT NOT NULL CHECK (length(trim(consented_at))>0),
  submitted_at TEXT NOT NULL,
  pending_email_key TEXT,
  submission_idempotency_hash TEXT UNIQUE
    CHECK (submission_idempotency_hash IS NULL OR
      (length(submission_idempotency_hash)=64 AND lower(submission_idempotency_hash)=submission_idempotency_hash)),
  reviewed_at TEXT,
  reviewed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  approved_staff_member_id TEXT REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR length(trim(rejection_reason)) BETWEEN 1 AND 500),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  -- Approval must create/link Staff only; NO Access ID, password or PIN column.
  CHECK (
    (status='PENDING' AND pending_email_key IS NOT NULL AND pending_email_key=email_normalized
      AND reviewed_at IS NULL AND reviewed_by_user_id IS NULL
      AND approved_staff_member_id IS NULL AND rejection_reason IS NULL)
    OR (status='APPROVED' AND pending_email_key IS NULL
      AND reviewed_at IS NOT NULL AND reviewed_by_user_id IS NOT NULL
      AND approved_staff_member_id IS NOT NULL AND rejection_reason IS NULL)
    OR (status='REJECTED' AND pending_email_key IS NULL
      AND reviewed_at IS NOT NULL AND reviewed_by_user_id IS NOT NULL
      AND approved_staff_member_id IS NULL AND rejection_reason IS NOT NULL)
  ),
  UNIQUE (center_id, pending_email_key)
);
CREATE INDEX idx_workforce_staff_center_registration_queue
  ON workforce_staff_center_registration_requests(center_id, status, submitted_at, id);
CREATE INDEX idx_workforce_staff_center_registration_approved_member
  ON workforce_staff_center_registration_requests(approved_staff_member_id)
  WHERE approved_staff_member_id IS NOT NULL;

-- Private object metadata; R2 object reads are separately subject to Core ACL.
CREATE TABLE workforce_staff_center_registration_documents (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  registration_request_id TEXT NOT NULL REFERENCES workforce_staff_center_registration_requests(id) ON DELETE RESTRICT,
  document_kind TEXT NOT NULL CHECK (document_kind='government_id'),
  side TEXT NOT NULL CHECK (side IN ('front','back')),
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  sha256 TEXT NOT NULL CHECK (length(sha256)=64 AND lower(sha256)=sha256),
  etag TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (registration_request_id, side)
);

-- Exactly one immutable review command per application. Retry must replay the
-- stored response or fail, not create Staff/Center membership a second time.
CREATE TABLE workforce_staff_center_registration_review_commands (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  registration_request_id TEXT NOT NULL UNIQUE REFERENCES workforce_staff_center_registration_requests(id) ON DELETE RESTRICT,
  command_type TEXT NOT NULL CHECK (command_type IN ('APPROVE','REJECT')),
  idempotency_key_hash TEXT NOT NULL UNIQUE
    CHECK (length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_workforce_staff_center_registration_review_actor
  ON workforce_staff_center_registration_review_commands(created_by_user_id, created_at);

-- No seed, legacy backfill or real applicant data in the migration.
