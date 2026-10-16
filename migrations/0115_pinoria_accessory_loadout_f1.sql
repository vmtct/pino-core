-- PAP-630: independent accessory loadout storage; character loadout remains unchanged.
CREATE TABLE pinoria_accessory_loadouts (
  student_profile_id TEXT PRIMARY KEY REFERENCES student_profiles(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 0 CHECK(version >= 0),
  last_command_key_hash TEXT,
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT
);
CREATE TABLE pinoria_accessory_loadout_slots (
  student_profile_id TEXT NOT NULL REFERENCES pinoria_accessory_loadouts(student_profile_id) ON DELETE RESTRICT,
  slot_index INTEGER NOT NULL CHECK(slot_index BETWEEN 1 AND 8),
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  PRIMARY KEY(student_profile_id, slot_index),
  UNIQUE(student_profile_id, variant_id)
);
CREATE INDEX idx_pinoria_accessory_loadout_variant ON pinoria_accessory_loadout_slots(variant_id);
CREATE TRIGGER pinoria_accessory_loadout_catalog_guard BEFORE INSERT ON pinoria_accessory_loadout_slots
WHEN NOT EXISTS (
  SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id
  WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE' AND w.item_type='ACCESSORY'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_CATALOG_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_accessory_loadout_ownership_guard BEFORE INSERT ON pinoria_accessory_loadout_slots
WHEN NOT EXISTS (
  SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.variant_id
) AND NOT EXISTS (
  SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.variant_id
) OR EXISTS (
  SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=NEW.student_profile_id AND r.variant_id=NEW.variant_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_UNOWNED_VARIANT'); END;
CREATE TRIGGER pinoria_accessory_revocation_equipped_guard BEFORE INSERT ON pinoria_wearable_variant_revocations
WHEN EXISTS (
  SELECT 1 FROM pinoria_accessory_loadout_slots s WHERE s.student_profile_id=NEW.student_profile_id AND s.variant_id=NEW.variant_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_VARIANT_EQUIPPED'); END;
CREATE TRIGGER pinoria_accessory_catalog_item_guard BEFORE UPDATE OF item_type,status ON pinoria_wearable_items
WHEN (NEW.item_type<>'ACCESSORY' OR NEW.status<>'ACTIVE') AND EXISTS (
  SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_accessory_loadout_slots s ON s.variant_id=v.id WHERE v.wearable_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_CATALOG_IN_USE'); END;
CREATE TRIGGER pinoria_accessory_catalog_variant_guard BEFORE UPDATE OF wearable_id,status ON pinoria_wearable_variants
WHEN (NEW.wearable_id<>OLD.wearable_id OR NEW.status<>'ACTIVE') AND EXISTS (
  SELECT 1 FROM pinoria_accessory_loadout_slots s WHERE s.variant_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_CATALOG_IN_USE'); END;
CREATE TRIGGER pinoria_accessory_loadout_version_guard BEFORE UPDATE OF version ON pinoria_accessory_loadouts
WHEN NEW.version<>OLD.version+1 OR NEW.last_command_key_hash IS NULL
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_STALE_VERSION'); END;
CREATE TRIGGER pinoria_accessory_loadout_learner_guard BEFORE INSERT ON pinoria_accessory_loadouts
WHEN NOT EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_LEARNER_UNAVAILABLE'); END;
-- Abort the entire atomic batch (including audit) when the optimistic write lost.
-- A no-op guarded receipt must never certify an unsuccessful accessory mutation.
CREATE TRIGGER pinoria_accessory_receipt_cas_guard BEFORE INSERT ON command_receipts
WHEN NEW.command_scope='pinoria.wardrobe.accessories.apply' AND NOT EXISTS (
  SELECT 1 FROM pinoria_accessory_loadouts h
  WHERE h.student_profile_id=json_extract(NEW.result_json,'$.studentProfileId')
    AND h.version=json_extract(NEW.result_json,'$.version')
    AND h.last_command_key_hash=NEW.idempotency_key_hash
)
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_STALE_VERSION'); END;

CREATE TRIGGER pinoria_accessory_loadout_learner_update_guard BEFORE UPDATE ON pinoria_accessory_loadouts
WHEN NOT EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_ACCESSORY_LEARNER_UNAVAILABLE'); END;
