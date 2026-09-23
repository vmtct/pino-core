-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE ai_change_sets (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  source TEXT NOT NULL CHECK (source IN ('GPT')),
  purpose TEXT NOT NULL CHECK (length(trim(purpose)) BETWEEN 1 AND 500),
  schema_version TEXT NOT NULL CHECK (schema_version='v1'),
  status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL','APPLYING','APPLIED','REJECTED','OUTCOME_UNKNOWN')),
  idempotency_key TEXT NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) BETWEEN 8 AND 200),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64 AND request_fingerprint=lower(request_fingerprint)),
  plan_json TEXT NOT NULL CHECK (json_valid(plan_json)),
  plan_hash TEXT NOT NULL CHECK (length(plan_hash)=64 AND plan_hash=lower(plan_hash)),
  validation_json TEXT NOT NULL CHECK (json_valid(validation_json)),
  preview_json TEXT NOT NULL CHECK (json_valid(preview_json)),
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  approved_at TEXT,
  rejected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  rejected_at TEXT,
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR length(trim(rejection_reason)) BETWEEN 1 AND 500),
  apply_attempt_id TEXT CHECK (apply_attempt_id IS NULL OR (length(apply_attempt_id)=36 AND lower(apply_attempt_id)=apply_attempt_id AND substr(apply_attempt_id,15,1)='7')),
  apply_started_at TEXT,
  applied_at TEXT,
  apply_receipt_json TEXT CHECK (apply_receipt_json IS NULL OR json_valid(apply_receipt_json)),
  reconcile_json TEXT CHECK (reconcile_json IS NULL OR json_valid(reconcile_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  CHECK ((status='PENDING_APPROVAL' AND rejected_at IS NULL AND applied_at IS NULL)
      OR (status='REJECTED' AND rejected_by_user_id IS NOT NULL AND rejected_at IS NOT NULL AND rejection_reason IS NOT NULL)
      OR (status IN ('APPLYING','OUTCOME_UNKNOWN') AND approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL AND apply_attempt_id IS NOT NULL AND apply_started_at IS NOT NULL)
      OR (status='APPLIED' AND approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL AND applied_at IS NOT NULL AND apply_receipt_json IS NOT NULL))
);

CREATE INDEX idx_ai_change_sets_status_submitted
  ON ai_change_sets(status, submitted_at DESC, id DESC);

CREATE TRIGGER ai_change_sets_plan_immutable
BEFORE UPDATE OF source,purpose,schema_version,idempotency_key,request_fingerprint,plan_json,plan_hash,submitted_at ON ai_change_sets
BEGIN
  SELECT RAISE(ABORT,'AI_CHANGE_SET_PLAN_IMMUTABLE');
END;

CREATE TRIGGER ai_change_sets_status_transition
BEFORE UPDATE OF status ON ai_change_sets
WHEN NOT (
  NEW.status = OLD.status
  OR (OLD.status='PENDING_APPROVAL' AND NEW.status IN ('APPLYING','REJECTED'))
  OR (OLD.status='APPLYING' AND NEW.status IN ('APPLIED','OUTCOME_UNKNOWN','PENDING_APPROVAL'))
  OR (OLD.status='OUTCOME_UNKNOWN' AND NEW.status IN ('APPLIED','PENDING_APPROVAL'))
)
BEGIN
  SELECT RAISE(ABORT,'AI_CHANGE_SET_INVALID_TRANSITION');
END;

CREATE TRIGGER ai_change_sets_applied_terminal
BEFORE UPDATE ON ai_change_sets
WHEN OLD.status='APPLIED'
BEGIN
  SELECT RAISE(ABORT,'AI_CHANGE_SET_TERMINAL');
END;

CREATE TRIGGER ai_change_sets_rejected_terminal
BEFORE UPDATE ON ai_change_sets
WHEN OLD.status='REJECTED'
BEGIN
  SELECT RAISE(ABORT,'AI_CHANGE_SET_TERMINAL');
END;
