-- PAP-2864 MIG-0225: Global Tag typed record associations and immutable command receipts.
-- The owning record adapter supplies actual record ACL, lifecycle and CAS,
-- and removes its associations in the same transaction as native record deletion.
CREATE TABLE global_tag_associations (
  record_kind TEXT NOT NULL CHECK(length(record_kind) BETWEEN 1 AND 64 AND record_kind NOT GLOB '*[^a-z0-9_]*'),
  record_id TEXT NOT NULL CHECK(length(record_id)=36 AND lower(record_id)=record_id
    AND substr(record_id,9,1)='-' AND substr(record_id,14,1)='-' AND substr(record_id,19,1)='-' AND substr(record_id,24,1)='-'
    AND substr(record_id,15,1)='7' AND substr(record_id,20,1) IN ('8','9','a','b')
    AND length(replace(record_id,'-',''))=32 AND replace(record_id,'-','') NOT GLOB '*[^a-f0-9]*'),
  tag_id TEXT NOT NULL REFERENCES global_tag_definitions(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  PRIMARY KEY(record_kind,record_id,tag_id)
);
CREATE INDEX idx_global_tag_associations_filter ON global_tag_associations(record_kind,tag_id,record_id);
CREATE TRIGGER global_tag_association_insert_guard BEFORE INSERT ON global_tag_associations
WHEN NOT EXISTS(SELECT 1 FROM global_tag_definitions WHERE id=NEW.tag_id AND status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_ASSOCIATION_TAG_NOT_ACTIVE'); END;
CREATE TRIGGER global_tag_association_update_guard BEFORE UPDATE ON global_tag_associations
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_ASSOCIATION_IMMUTABLE'); END;
CREATE TABLE global_tag_association_receipts (
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND idempotency_key_hash NOT GLOB '*[^a-f0-9]*'),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND request_fingerprint NOT GLOB '*[^a-f0-9]*'),
  record_kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  audit_event_id TEXT NOT NULL UNIQUE REFERENCES audit_events(id) ON DELETE RESTRICT,
  result_json TEXT NOT NULL CHECK(json_valid(result_json) AND json_type(result_json)='object'),
  completed_at TEXT NOT NULL,
  PRIMARY KEY(actor_user_id,idempotency_key_hash)
);
CREATE TRIGGER global_tag_association_receipt_update_guard BEFORE UPDATE ON global_tag_association_receipts
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_ASSOCIATION_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER global_tag_association_receipt_delete_guard BEFORE DELETE ON global_tag_association_receipts
BEGIN SELECT RAISE(ABORT,'GLOBAL_TAG_ASSOCIATION_RECEIPT_IMMUTABLE'); END;
