-- PAP-1354 / PAP-1097 S5: Greenfield SelfId + canonical ItemId loadout.
-- Keep LF line endings for remote D1 migration parsing. No legacy Variant/Character backfill.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_self_loadouts (
  self_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 0 CHECK(version>=0),
  last_command_key_hash TEXT CHECK(last_command_key_hash IS NULL OR (length(last_command_key_hash)=64 AND lower(last_command_key_hash)=last_command_key_hash)),
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT
);

CREATE TABLE pinoria_self_loadout_command_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  command_scope TEXT NOT NULL CHECK(command_scope IN ('SAVE_SLOTS')),
  idempotency_key_hash TEXT NOT NULL CHECK(length(idempotency_key_hash)=64 AND lower(idempotency_key_hash)=idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64 AND lower(request_fingerprint)=request_fingerprint),
  expected_version INTEGER NOT NULL CHECK(expected_version>=0),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL CHECK(length(trim(request_id))>0),
  created_at TEXT NOT NULL,
  UNIQUE(command_scope,idempotency_key_hash)
);

CREATE TABLE pinoria_self_loadout_slots (
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  slot TEXT NOT NULL CHECK(slot IN ('AURA_GROUND','AURA_BACK','BACK','OUTFIT','HAIR','FACE','HEADWEAR','PATH_MARK')),
  item_id TEXT NOT NULL REFERENCES pinoria_items(id) ON DELETE RESTRICT,
  loadout_version INTEGER NOT NULL CHECK(loadout_version>0),
  item_revision INTEGER NOT NULL CHECK(item_revision>0),
  display_name_snapshot TEXT NOT NULL CHECK(length(trim(display_name_snapshot)) BETWEEN 1 AND 160),
  asset_key_snapshot TEXT NOT NULL CHECK(length(trim(asset_key_snapshot)) BETWEEN 1 AND 1024),
  asset_mime_type_snapshot TEXT NOT NULL CHECK(asset_mime_type_snapshot IN ('image/png','image/webp')),
  asset_sha256_snapshot TEXT NOT NULL CHECK(length(asset_sha256_snapshot)=64 AND lower(asset_sha256_snapshot)=asset_sha256_snapshot),
  position_x_snapshot REAL NOT NULL CHECK(position_x_snapshot>=-1 AND position_x_snapshot<=1),
  position_y_snapshot REAL NOT NULL CHECK(position_y_snapshot>=-1 AND position_y_snapshot<=1),
  scale_snapshot REAL NOT NULL CHECK(scale_snapshot>0 AND scale_snapshot<=10),
  rotation_degrees_snapshot REAL CHECK(rotation_degrees_snapshot IS NULL OR (rotation_degrees_snapshot>=-360 AND rotation_degrees_snapshot<=360)),
  PRIMARY KEY(self_id,slot),
  UNIQUE(self_id,item_id)
);

CREATE TABLE pinoria_self_loadout_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version>0),
  action TEXT NOT NULL CHECK(action IN ('SAVE_SLOTS','REVOKE_UNEQUIP')),
  before_slots_json TEXT NOT NULL CHECK(json_valid(before_slots_json)),
  after_slots_json TEXT NOT NULL CHECK(json_valid(after_slots_json)),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  request_id TEXT NOT NULL CHECK(length(trim(request_id))>0),
  created_at TEXT NOT NULL,
  UNIQUE(self_id,version)
);

CREATE INDEX idx_pinoria_self_loadout_slots_item ON pinoria_self_loadout_slots(item_id,self_id);
CREATE INDEX idx_pinoria_self_loadout_events_self ON pinoria_self_loadout_events(self_id,version);

CREATE TRIGGER pinoria_self_loadouts_update_guard
BEFORE UPDATE ON pinoria_self_loadouts
WHEN NEW.self_id<>OLD.self_id OR NEW.version<>OLD.version+1 OR NEW.updated_by_user_id IS NULL
  OR NEW.last_command_key_hash IS NULL
  OR NOT (
    EXISTS(SELECT 1 FROM pinoria_self_loadout_command_receipts r
      WHERE r.self_id=NEW.self_id AND r.command_scope='SAVE_SLOTS'
        AND r.idempotency_key_hash=NEW.last_command_key_hash AND r.expected_version=OLD.version)
    OR EXISTS(SELECT 1 FROM pinoria_self_item_command_receipts r
      WHERE r.self_id=NEW.self_id AND r.command_scope='REVOKE'
        AND r.idempotency_key_hash=NEW.last_command_key_hash
        AND json_extract(r.result_json,'$.status')='REVOKED')
  )
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_VERSION_CONFLICT'); END;

CREATE TRIGGER pinoria_self_loadout_receipt_insert_guard
BEFORE INSERT ON pinoria_self_loadout_command_receipts
WHEN NOT EXISTS(SELECT 1 FROM pinoria_self_loadouts l WHERE l.self_id=NEW.self_id AND l.version=NEW.expected_version)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_VERSION_CONFLICT'); END;
CREATE TRIGGER pinoria_self_item_revoke_equipped_guard
BEFORE UPDATE OF status ON pinoria_self_item_ownership
WHEN OLD.status='ACTIVE' AND NEW.status='REVOKED'
  AND EXISTS(SELECT 1 FROM pinoria_self_loadout_slots s WHERE s.self_id=OLD.self_id AND s.item_id=OLD.item_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_ITEM_EQUIPPED_REVOKE_REQUIRES_ATOMIC_UNEQUIP'); END;

CREATE TRIGGER pinoria_self_loadout_slots_insert_guard
BEFORE INSERT ON pinoria_self_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_self_loadouts l
  JOIN pinoria_self_loadout_command_receipts r ON r.self_id=l.self_id AND r.command_scope='SAVE_SLOTS'
    AND r.idempotency_key_hash=l.last_command_key_hash
  WHERE l.self_id=NEW.self_id AND l.version=NEW.loadout_version
)
OR NOT EXISTS(
  SELECT 1 FROM pinoria_self_item_ownership o
  WHERE o.self_id=NEW.self_id AND o.item_id=NEW.item_id AND o.status='ACTIVE'
)
OR NOT EXISTS(
  SELECT 1 FROM pinoria_items i
  WHERE i.id=NEW.item_id AND i.slot=NEW.slot
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_SLOT_GUARD'); END;

CREATE TRIGGER pinoria_self_loadout_slots_update_guard
BEFORE UPDATE ON pinoria_self_loadout_slots
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_SLOT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_self_loadout_slots_delete_guard
BEFORE DELETE ON pinoria_self_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_self_loadouts l
  WHERE l.self_id=OLD.self_id AND l.version=OLD.loadout_version+1
    AND (
      EXISTS(SELECT 1 FROM pinoria_self_loadout_command_receipts r
        WHERE r.self_id=l.self_id AND r.command_scope='SAVE_SLOTS'
          AND r.idempotency_key_hash=l.last_command_key_hash)
      OR EXISTS(SELECT 1 FROM pinoria_self_item_command_receipts r
        WHERE r.self_id=l.self_id AND r.command_scope='REVOKE'
          AND r.idempotency_key_hash=l.last_command_key_hash
          AND json_extract(r.result_json,'$.itemId')=OLD.item_id
          AND json_extract(r.result_json,'$.status')='REVOKED')
    )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_SLOT_DELETE_GUARD'); END;

CREATE TRIGGER pinoria_self_loadout_receipt_update_guard
BEFORE UPDATE ON pinoria_self_loadout_command_receipts
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_loadout_receipt_delete_guard
BEFORE DELETE ON pinoria_self_loadout_command_receipts
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_RECEIPT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_loadout_event_update_guard
BEFORE UPDATE ON pinoria_self_loadout_events
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_loadout_event_delete_guard
BEFORE DELETE ON pinoria_self_loadout_events
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_LOADOUT_EVENT_IMMUTABLE'); END;
