-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

-- Bounded PNR-WARD ↔ PNR-WISH taxonomy reconcile. Preserve all catalog identity/data,
-- rename the legacy WINGS slot to BACK, and widen only the shared wearable slot enum.
CREATE TABLE pinoria_wearable_items_v61 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  wearable_key TEXT NOT NULL UNIQUE CHECK(length(trim(wearable_key)) BETWEEN 1 AND 120 AND wearable_key=lower(wearable_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  slot TEXT NOT NULL CHECK(slot IN ('HEAD/HAIR','FACE','HEADWEAR','OUTFIT','WINGS','BACK')),
  rarity TEXT NOT NULL CHECK(rarity IN ('COMMON','RARE','MYTHIC')),
  set_id TEXT REFERENCES pinoria_wearable_sets(id) ON DELETE RESTRICT,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  status TEXT NOT NULL CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
INSERT INTO pinoria_wearable_items_v61(id,wearable_key,display_name,slot,rarity,set_id,metadata_json,status,created_at,updated_at,version)
SELECT id,wearable_key,display_name,slot,rarity,set_id,metadata_json,status,created_at,updated_at,version
FROM pinoria_wearable_items;
DROP TABLE pinoria_wearable_items;
ALTER TABLE pinoria_wearable_items_v61 RENAME TO pinoria_wearable_items;
CREATE INDEX idx_pinoria_wearable_items_set ON pinoria_wearable_items(set_id,slot);
PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;

-- Wish-owned variants remain in pinoria_student_wearable_variants. Manual MVP grants
-- are additive and are reconciled into the same ownership projection by Core reads.
CREATE TABLE pinoria_manual_wearable_variant_grants (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  acquisition_provenance TEXT NOT NULL CHECK(acquisition_provenance IN ('MVP_SEED','STAFF_GRANT')),
  source_reference TEXT NOT NULL CHECK(length(trim(source_reference)) BETWEEN 1 AND 160),
  granted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  wardrobe_version_before INTEGER NOT NULL CHECK(wardrobe_version_before>=0),
  PRIMARY KEY(student_profile_id,variant_id)
);

CREATE INDEX idx_pinoria_manual_variant_grants_student
  ON pinoria_manual_wearable_variant_grants(student_profile_id,granted_at,variant_id);

CREATE TRIGGER pinoria_manual_variant_grant_learner_guard
BEFORE INSERT ON pinoria_manual_wearable_variant_grants
WHEN NOT EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LEARNER_UNAVAILABLE'); END;

CREATE TRIGGER pinoria_manual_variant_grant_catalog_guard
BEFORE INSERT ON pinoria_manual_wearable_variant_grants
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v
  JOIN pinoria_wearable_items w ON w.id=v.wearable_id
  WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'
    AND w.rarity='COMMON' AND json_extract(v.metadata_json,'$.wardrobeMvpGrantable')=1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_GRANT_NOT_ALLOWED'); END;

CREATE TRIGGER pinoria_manual_variant_grant_state_guard
BEFORE INSERT ON pinoria_manual_wearable_variant_grants
WHEN NOT (
  (NEW.wardrobe_version_before=0 AND NOT EXISTS(
    SELECT 1 FROM pinoria_wardrobe_state s WHERE s.student_profile_id=NEW.student_profile_id
  ))
  OR EXISTS(
    SELECT 1 FROM pinoria_wardrobe_state s
    WHERE s.student_profile_id=NEW.student_profile_id AND s.version=NEW.wardrobe_version_before
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_manual_variant_grant_wish_duplicate_guard
BEFORE INSERT ON pinoria_manual_wearable_variant_grants
WHEN EXISTS(
  SELECT 1 FROM pinoria_student_wearable_variants o
  WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.variant_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_VARIANT_ALREADY_OWNED'); END;

CREATE TRIGGER pinoria_wish_variant_manual_duplicate_guard
BEFORE INSERT ON pinoria_student_wearable_variants
WHEN EXISTS(
  SELECT 1 FROM pinoria_manual_wearable_variant_grants g
  WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.variant_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_VARIANT_ALREADY_OWNED'); END;

CREATE TRIGGER pinoria_manual_variant_grant_update_guard
BEFORE UPDATE ON pinoria_manual_wearable_variant_grants
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_GRANT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_manual_variant_grant_delete_guard
BEFORE DELETE ON pinoria_manual_wearable_variant_grants
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_GRANT_IMMUTABLE'); END;

CREATE TABLE pinoria_character_loadouts (
  character_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_characters(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL UNIQUE REFERENCES student_profiles(id) ON DELETE RESTRICT,
  last_command_key_hash TEXT NOT NULL CHECK(length(last_command_key_hash)=64 AND last_command_key_hash=lower(last_command_key_hash)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE pinoria_character_loadout_slots (
  character_id TEXT NOT NULL REFERENCES pinoria_character_loadouts(character_id) ON DELETE RESTRICT,
  slot TEXT NOT NULL CHECK(slot IN ('HEAD/HAIR','FACE','HEADWEAR','OUTFIT','WINGS','BACK')),
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  loadout_version INTEGER NOT NULL CHECK(loadout_version>0),
  PRIMARY KEY(character_id,slot)
);
CREATE INDEX idx_pinoria_character_loadout_slots_variant ON pinoria_character_loadout_slots(variant_id,character_id);

CREATE TRIGGER pinoria_character_loadout_character_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NOT EXISTS(SELECT 1 FROM pinoria_characters c WHERE c.id=NEW.character_id AND c.student_profile_id=NEW.student_profile_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CHARACTER_MISMATCH'); END;
CREATE TRIGGER pinoria_character_loadout_insert_learner_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NOT EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LEARNER_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_update_identity_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NEW.character_id<>OLD.character_id OR NEW.student_profile_id<>OLD.student_profile_id OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_IMMUTABLE_IDENTITY'); END;
CREATE TRIGGER pinoria_character_loadout_update_learner_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NOT EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LEARNER_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_delete_guard
BEFORE DELETE ON pinoria_character_loadouts
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_character_loadout_slot_version_guard
BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_receipt_guard
BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_character_loadouts l JOIN command_receipts r ON r.command_scope='pinoria.wardrobe.loadout.apply' AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id
  WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version AND CAST(json_extract(r.result_json,'$.version') AS INTEGER)=l.version
    AND json_extract(json_extract(r.result_json,'$.slots'),'$."' || NEW.slot || '"')=NEW.variant_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_learner_guard
BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN student_profiles s ON s.id=l.student_profile_id WHERE l.character_id=NEW.character_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LEARNER_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_catalog_guard
BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_compatibility_guard
BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.variant_id AND (w.slot=NEW.slot OR (w.slot='WINGS' AND NEW.slot='BACK')))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_SLOT_MISMATCH'); END;
CREATE TRIGGER pinoria_character_loadout_slot_ownership_guard
BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_character_loadouts l WHERE l.character_id=NEW.character_id AND (
    EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=l.student_profile_id AND o.variant_id=NEW.variant_id)
    OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=l.student_profile_id AND g.variant_id=NEW.variant_id)
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_UNOWNED_VARIANT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_update_guard
BEFORE UPDATE ON pinoria_character_loadout_slots
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_SLOT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_delete_guard
BEFORE DELETE ON pinoria_character_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_character_loadouts l JOIN command_receipts r ON r.command_scope='pinoria.wardrobe.loadout.apply' AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id
  WHERE l.character_id=OLD.character_id AND l.version=OLD.loadout_version+1 AND CAST(json_extract(r.result_json,'$.version') AS INTEGER)=l.version
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_SLOT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_equipped_wearable_catalog_guard
BEFORE UPDATE OF slot,status ON pinoria_wearable_items
WHEN (NEW.slot<>OLD.slot OR NEW.status<>'ACTIVE') AND EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_character_loadout_slots s ON s.variant_id=v.id WHERE v.wearable_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_IN_USE'); END;
CREATE TRIGGER pinoria_equipped_variant_catalog_guard
BEFORE UPDATE OF wearable_id,status ON pinoria_wearable_variants
WHEN (NEW.wearable_id<>OLD.wearable_id OR NEW.status<>'ACTIVE') AND EXISTS(
  SELECT 1 FROM pinoria_character_loadout_slots s WHERE s.variant_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_IN_USE'); END;

-- House presence consumers keep the legacy ARRIVAL/DEPARTURE payload contract. This
-- additive cursor stream can also carry hidden reconciliation markers when Wardrobe
-- changes while a learner is present; clients then reload the canonical snapshot.
CREATE TABLE pinoria_house_projection_stream (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  stream_kind TEXT NOT NULL CHECK(stream_kind IN ('HOUSE_EVENT','RECONCILE_REQUIRED')),
  house_event_id TEXT REFERENCES pinoria_house_events(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  character_id TEXT NOT NULL REFERENCES pinoria_characters(id) ON DELETE RESTRICT,
  occurred_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at TEXT NOT NULL,
  CHECK((stream_kind='HOUSE_EVENT' AND house_event_id IS NOT NULL) OR (stream_kind='RECONCILE_REQUIRED' AND house_event_id IS NULL))
);
CREATE UNIQUE INDEX idx_pinoria_house_projection_event
  ON pinoria_house_projection_stream(house_event_id) WHERE house_event_id IS NOT NULL;
CREATE INDEX idx_pinoria_house_projection_center_cursor
  ON pinoria_house_projection_stream(center_id,sequence);
CREATE TRIGGER pinoria_house_projection_stream_update_guard
BEFORE UPDATE ON pinoria_house_projection_stream
BEGIN SELECT RAISE(ABORT,'PINORIA_HOUSE_PROJECTION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_house_projection_stream_delete_guard
BEFORE DELETE ON pinoria_house_projection_stream
BEGIN SELECT RAISE(ABORT,'PINORIA_HOUSE_PROJECTION_IMMUTABLE'); END;

INSERT INTO pinoria_house_projection_stream(
  sequence,center_id,stream_kind,house_event_id,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at
)
SELECT sequence,center_id,'HOUSE_EVENT',id,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at
FROM pinoria_house_events ORDER BY sequence;
