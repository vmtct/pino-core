-- PAP-2444 / PAP-2004 / PAP-220
-- Two-stage Manager review and Founder finalization for selected-Center registrations.
-- Unnumbered candidate; do not apply until migration JIT and guarded Staging delivery.
-- New requests record the affirmative checkbox consent validated by the trusted public intake route.
-- Existing requests remain NULL because historical consent cannot be inferred.
ALTER TABLE workforce_staff_registration_requests ADD COLUMN consent_recorded_at TEXT;
ALTER TABLE workforce_staff_registration_requests ADD COLUMN consent_version TEXT;

CREATE TRIGGER staff_registration_consent_insert_guard
BEFORE INSERT ON workforce_staff_registration_requests
WHEN NEW.consent_recorded_at IS NULL OR length(trim(NEW.consent_recorded_at))=0
  OR NEW.consent_version IS NULL OR length(trim(NEW.consent_version))=0
BEGIN
  SELECT RAISE(ABORT,'STAFF_REGISTRATION_AFFIRMATIVE_CONSENT_REQUIRED');
END;

CREATE TRIGGER staff_registration_consent_immutable
BEFORE UPDATE OF consent_recorded_at,consent_version ON workforce_staff_registration_requests
WHEN OLD.consent_recorded_at IS NOT NEW.consent_recorded_at OR OLD.consent_version IS NOT NEW.consent_version
BEGIN
  SELECT RAISE(ABORT,'STAFF_REGISTRATION_CONSENT_IMMUTABLE');
END;

CREATE TABLE workforce_staff_registration_review_receipts (
  receipt_id TEXT PRIMARY KEY NOT NULL REFERENCES workforce_staff_registration_requests(id) ON DELETE RESTRICT,
  registration_request_id TEXT NOT NULL UNIQUE REFERENCES workforce_staff_registration_requests(id) ON DELETE RESTRICT,
  selected_center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('APPROVE','REJECT')),
  expected_version INTEGER NOT NULL CHECK (expected_version >= 1),
  dossier_sha256 TEXT NOT NULL CHECK (length(dossier_sha256)=64 AND lower(dossier_sha256)=dossier_sha256),
  reason TEXT CHECK (reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 500),
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK (length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  reviewed_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK ((decision='APPROVE' AND reason IS NULL) OR (decision='REJECT' AND reason IS NOT NULL))
);

CREATE INDEX idx_staff_registration_review_receipts_center
  ON workforce_staff_registration_review_receipts(selected_center_id,decision,created_at,registration_request_id);

CREATE TRIGGER staff_registration_review_receipt_insert_guard
BEFORE INSERT ON workforce_staff_registration_review_receipts
WHEN NOT EXISTS (
  SELECT 1 FROM workforce_staff_registration_requests r
  JOIN centers c ON c.id=r.selected_center_id AND c.status='active'
  WHERE r.id=NEW.registration_request_id
    AND NEW.receipt_id=NEW.registration_request_id
    AND r.selected_center_id=NEW.selected_center_id
    AND r.status='PENDING'
    AND r.version=NEW.expected_version
)
BEGIN
  SELECT RAISE(ABORT,'STAFF_REGISTRATION_REVIEW_RECEIPT_STALE_OR_FOREIGN');
END;

CREATE TRIGGER staff_registration_review_receipt_no_update
BEFORE UPDATE ON workforce_staff_registration_review_receipts
BEGIN
  SELECT RAISE(ABORT,'STAFF_REGISTRATION_REVIEW_RECEIPT_IMMUTABLE');
END;

CREATE TRIGGER staff_registration_review_receipt_no_delete
BEFORE DELETE ON workforce_staff_registration_review_receipts
BEGIN
  SELECT RAISE(ABORT,'STAFF_REGISTRATION_REVIEW_RECEIPT_IMMUTABLE');
END;

CREATE TABLE workforce_staff_registration_finalizations (
  finalization_id TEXT PRIMARY KEY NOT NULL CHECK (length(finalization_id)=36 AND lower(finalization_id)=finalization_id AND substr(finalization_id,15,1)='7'),
  registration_request_id TEXT NOT NULL UNIQUE REFERENCES workforce_staff_registration_requests(id) ON DELETE RESTRICT,
  review_receipt_id TEXT NOT NULL UNIQUE REFERENCES workforce_staff_registration_review_receipts(receipt_id) ON DELETE RESTRICT,
  selected_center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  role_id TEXT NOT NULL REFERENCES access_roles(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  access_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  expected_version INTEGER NOT NULL CHECK (expected_version >= 1),
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK (length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  finalized_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_staff_registration_finalizations_center
  ON workforce_staff_registration_finalizations(selected_center_id,created_at,registration_request_id);

CREATE TRIGGER staff_registration_finalization_insert_guard
BEFORE INSERT ON workforce_staff_registration_finalizations
WHEN NOT EXISTS (
  SELECT 1 FROM workforce_staff_registration_requests r
  JOIN centers c ON c.id=r.selected_center_id AND c.status='active'
  JOIN workforce_staff_registration_review_receipts rr
    ON rr.receipt_id=NEW.review_receipt_id
    AND rr.registration_request_id=r.id
    AND rr.selected_center_id=c.id
    AND rr.decision='APPROVE'
    AND rr.expected_version=NEW.expected_version
  JOIN workforce_staff_members s ON s.id=NEW.staff_member_id AND s.status='active'
  JOIN access_users u ON u.id=NEW.access_user_id AND u.staff_member_id=s.id AND u.status='active'
  JOIN access_roles ar ON ar.id=NEW.role_id AND ar.status='active' AND ar.role_key<>'founder'
  JOIN access_role_assignments a ON a.user_id=u.id AND a.role_id=ar.id
    AND a.scope_type='CENTER' AND a.scope_id=c.id AND a.status='active'
    AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  WHERE r.id=NEW.registration_request_id
    AND r.selected_center_id=NEW.selected_center_id
    AND r.status='PENDING'
    AND r.version=NEW.expected_version
    AND (SELECT COUNT(*) FROM access_role_assignments active_assignment
      WHERE active_assignment.user_id=u.id AND active_assignment.status='active'
      AND active_assignment.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      AND (active_assignment.effective_until IS NULL OR active_assignment.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')))=1
)
BEGIN
  SELECT RAISE(ABORT,'STAFF_REGISTRATION_FINALIZATION_RECEIPT_STALE_OR_FOREIGN');
END;

CREATE TRIGGER staff_registration_finalization_no_update
BEFORE UPDATE ON workforce_staff_registration_finalizations
BEGIN
  SELECT RAISE(ABORT,'STAFF_REGISTRATION_FINALIZATION_IMMUTABLE');
END;

CREATE TRIGGER staff_registration_finalization_no_delete
BEFORE DELETE ON workforce_staff_registration_finalizations
BEGIN
  SELECT RAISE(ABORT,'STAFF_REGISTRATION_FINALIZATION_IMMUTABLE');
END;

CREATE TRIGGER staff_registration_center_decision_guard
BEFORE UPDATE OF status ON workforce_staff_registration_requests
WHEN OLD.selected_center_id IS NOT NULL AND NEW.status<>OLD.status
BEGIN
  SELECT CASE
    WHEN NEW.status='APPROVED' AND (
      NEW.version<>OLD.version+1 OR NOT EXISTS (
        SELECT 1 FROM workforce_staff_registration_finalizations f
        JOIN workforce_staff_registration_review_receipts rr ON rr.receipt_id=f.review_receipt_id
        WHERE f.registration_request_id=OLD.id
          AND f.selected_center_id=OLD.selected_center_id
          AND f.expected_version=OLD.version
          AND f.staff_member_id=NEW.approved_staff_member_id
          AND f.access_user_id=NEW.approved_access_user_id
          AND rr.decision='APPROVE'
          AND rr.expected_version=OLD.version
      )
    ) THEN RAISE(ABORT,'STAFF_REGISTRATION_APPROVAL_REQUIRES_FOUNDER_FINALIZATION')
    WHEN NEW.status='REJECTED' AND (
      NEW.version<>OLD.version+1 OR NOT EXISTS (
        SELECT 1 FROM workforce_staff_registration_review_receipts rr
        WHERE rr.registration_request_id=OLD.id
          AND rr.selected_center_id=OLD.selected_center_id
          AND rr.decision='REJECT'
          AND rr.expected_version=OLD.version
          AND rr.reviewed_by_user_id=NEW.reviewed_by_user_id
      )
    ) THEN RAISE(ABORT,'STAFF_REGISTRATION_REJECTION_REQUIRES_CENTER_REVIEW')
  END;
END;
