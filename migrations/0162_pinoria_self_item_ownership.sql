-- PAP-1299 / PAP-1121 / Epic PAP-1097. Greenfield Pinoria Self + canonical Item ownership.
-- Migration 0161 is owned by Pinoria TV; 0162 must not be merged/deployed ahead of 0161.
-- Additive only: no legacy Student/Variant/Wish/Shop table reads, rewrites, or backfill.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_self_item_ownership (
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  item_id TEXT NOT NULL REFERENCES pinoria_items(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),
  revision INTEGER NOT NULL CHECK(revision>0),
  provenance TEXT NOT NULL CHECK(provenance IN ('BO_MANUAL','STARTER_SET','SYSTEM')),
  last_actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  last_reason TEXT NOT NULL CHECK(length(trim(last_reason)) BETWEEN 1 AND 1000),
  first_granted_at TEXT NOT NULL,
  revoked_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(self_id,item_id),
  CHECK((status='ACTIVE' AND revoked_at IS NULL) OR (status='REVOKED' AND revoked_at IS NOT NULL))
);
CREATE INDEX idx_pinoria_self_item_ownership_active ON pinoria_self_item_ownership(self_id,status,item_id);

-- A Set is a composition selection, not an owned wearable. Only a Published concrete
-- Item can become ACTIVE; historical entitlement remains when the Item is unpublished.
CREATE TRIGGER pinoria_self_item_owner_insert_guard BEFORE INSERT ON pinoria_self_item_ownership
WHEN NEW.status<>'ACTIVE' OR NEW.revision<>1 OR NOT EXISTS (
  SELECT 1 FROM pinoria_selfs s WHERE s.id=NEW.self_id AND s.status='ACTIVE'
) OR NOT EXISTS (
  SELECT 1 FROM pinoria_items i WHERE i.id=NEW.item_id
    AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_INELIGIBLE_GRANT'); END;

CREATE TRIGGER pinoria_self_item_owner_update_guard BEFORE UPDATE ON pinoria_self_item_ownership
WHEN NEW.self_id<>OLD.self_id OR NEW.item_id<>OLD.item_id
 OR NEW.first_granted_at<>OLD.first_granted_at OR NEW.revision<>OLD.revision+1
 OR NEW.status=OLD.status
 OR (NEW.status='ACTIVE' AND NOT EXISTS (
   SELECT 1 FROM pinoria_selfs s JOIN pinoria_items i
    ON i.id=NEW.item_id WHERE s.id=NEW.self_id AND s.status='ACTIVE'
    AND i.status='PUBLISHED' AND i.item_type IN ('WEARABLE','ACCESSORY')
 ))
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_INVALID_TRANSITION'); END;
CREATE TRIGGER pinoria_self_item_owner_no_delete BEFORE DELETE ON pinoria_self_item_ownership
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_OWNERSHIP_IMMUTABLE'); END;

CREATE TABLE pinoria_self_item_ownership_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  self_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0),
  action TEXT NOT NULL CHECK(action IN ('GRANT','REVOKE')),
  provenance TEXT NOT NULL CHECK(provenance IN ('BO_MANUAL','STARTER_SET','SYSTEM')),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  request_id TEXT NOT NULL CHECK(length(trim(request_id))>0),
  created_at TEXT NOT NULL,
  FOREIGN KEY(self_id,item_id) REFERENCES pinoria_self_item_ownership(self_id,item_id) ON DELETE RESTRICT,
  UNIQUE(self_id,item_id,revision)
);
CREATE INDEX idx_pinoria_self_item_events_self ON pinoria_self_item_ownership_events(self_id,created_at DESC);
CREATE TRIGGER pinoria_self_item_event_state_guard BEFORE INSERT ON pinoria_self_item_ownership_events
WHEN NOT EXISTS (
 SELECT 1 FROM pinoria_self_item_ownership o
 WHERE o.self_id=NEW.self_id AND o.item_id=NEW.item_id
 AND o.revision=NEW.revision
 AND o.status=CASE NEW.action WHEN 'GRANT' THEN 'ACTIVE' ELSE 'REVOKED' END
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_EVENT_STALE'); END;
CREATE TRIGGER pinoria_self_item_event_no_update BEFORE UPDATE ON pinoria_self_item_ownership_events
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_item_event_no_delete BEFORE DELETE ON pinoria_self_item_ownership_events
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_EVENT_IMMUTABLE'); END;

CREATE TABLE pinoria_self_item_command_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  command_scope TEXT NOT NULL CHECK(command_scope IN ('GRANT','REVOKE')),
  idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL CHECK(length(trim(request_id))>0),
  created_at TEXT NOT NULL,
  UNIQUE(command_scope,idempotency_key_hash)
);
CREATE TRIGGER pinoria_self_item_receipt_no_update BEFORE UPDATE ON pinoria_self_item_command_receipts
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_item_receipt_no_delete BEFORE DELETE ON pinoria_self_item_command_receipts
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_RECEIPT_IMMUTABLE'); END;
