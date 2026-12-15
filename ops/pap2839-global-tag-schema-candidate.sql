-- PAP-2839 candidate DDL. Not a numbered migration: promote only after JIT admission.
CREATE TABLE global_tag_definitions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  tag_key TEXT NOT NULL UNIQUE CHECK (length(tag_key) BETWEEN 1 AND 64
    AND tag_key=lower(tag_key) AND tag_key NOT GLOB '*[^a-z0-9-]*'
    AND substr(tag_key,1,1)<>'-' AND substr(tag_key,-1)<>'-' AND instr(tag_key,'--')=0),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 80 AND label=trim(label)),
  description TEXT CHECK (description IS NULL OR (length(description) BETWEEN 1 AND 500 AND description=trim(description))),
  color TEXT NOT NULL CHECK (color IN ('neutral','accent','info','success','warning','danger')),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','ARCHIVED')),
  version INTEGER NOT NULL CHECK (typeof(version)='integer' AND version BETWEEN 1 AND 9007199254740991),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT
);
CREATE INDEX idx_global_tag_active_key ON global_tag_definitions(status,tag_key);
CREATE TRIGGER global_tag_insert_guard BEFORE INSERT ON global_tag_definitions
WHEN NEW.status<>'ACTIVE' OR NEW.version<>1 OR NEW.created_at<>NEW.updated_at OR NEW.created_by_user_id<>NEW.updated_by_user_id
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_CREATE_INVALID'); END;
CREATE TRIGGER global_tag_update_guard BEFORE UPDATE ON global_tag_definitions
WHEN OLD.status='ARCHIVED' OR NEW.id<>OLD.id OR NEW.tag_key<>OLD.tag_key
  OR NEW.created_at<>OLD.created_at OR NEW.created_by_user_id<>OLD.created_by_user_id
  OR NEW.version<>OLD.version+1
  OR (NEW.status='ARCHIVED' AND (NEW.label<>OLD.label OR NEW.description IS NOT OLD.description OR NEW.color<>OLD.color))
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_IMMUTABLE_OR_VERSION'); END;
CREATE TRIGGER global_tag_delete_guard BEFORE DELETE ON global_tag_definitions
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_DELETE_FORBIDDEN'); END;

-- Existing command_receipts enforces one subject per command scope. A mutable definition
-- requires multiple commands on the same subject, with actor-scoped key uniqueness.
-- Preserve native audit_events and D1 atomic-write convention; retain original result snapshots.
CREATE TABLE global_tag_command_receipts (
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND idempotency_key_hash NOT GLOB '*[^0-9a-f]*'),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND request_fingerprint NOT GLOB '*[^0-9a-f]*'),
  tag_id TEXT NOT NULL REFERENCES global_tag_definitions(id) ON DELETE RESTRICT,
  audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT,
  result_json TEXT NOT NULL CHECK(json_valid(result_json) AND json_type(result_json)='object'),
  completed_at TEXT NOT NULL,
  PRIMARY KEY(actor_user_id,idempotency_key_hash)
);
CREATE TRIGGER global_tag_receipt_update_guard BEFORE UPDATE ON global_tag_command_receipts
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER global_tag_receipt_delete_guard BEFORE DELETE ON global_tag_command_receipts
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_RECEIPT_IMMUTABLE'); END;
