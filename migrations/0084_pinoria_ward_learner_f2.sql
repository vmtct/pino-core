-- PNR-WARD/F2-LEARNER: canonical eight-slot learner loadout.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;
DROP TRIGGER IF EXISTS pinoria_equipped_wearable_catalog_guard;
DROP TRIGGER IF EXISTS pinoria_equipped_variant_catalog_guard;
CREATE TABLE pinoria_character_loadout_slots_v68 (
  character_id TEXT NOT NULL REFERENCES pinoria_character_loadouts(character_id) ON DELETE RESTRICT,
  slot TEXT NOT NULL CHECK(slot IN ('HEAD/HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK')),
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  loadout_version INTEGER NOT NULL CHECK(loadout_version>0),
  PRIMARY KEY(character_id,slot)
);
INSERT INTO pinoria_character_loadout_slots_v68(character_id,slot,variant_id,loadout_version)
SELECT character_id,slot,variant_id,loadout_version FROM pinoria_character_loadout_slots;
DROP TABLE pinoria_character_loadout_slots;
ALTER TABLE pinoria_character_loadout_slots_v68 RENAME TO pinoria_character_loadout_slots;
CREATE INDEX idx_pinoria_character_loadout_slots_variant ON pinoria_character_loadout_slots(variant_id,character_id);
PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;

CREATE TRIGGER pinoria_character_loadout_slot_version_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_learner_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN student_profiles s ON s.id=l.student_profile_id WHERE l.character_id=NEW.character_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LEARNER_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_catalog_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_compatibility_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.variant_id AND (w.slot=NEW.slot OR (w.slot='WINGS' AND NEW.slot='BACK')))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_SLOT_MISMATCH'); END;
CREATE TRIGGER pinoria_character_loadout_slot_ownership_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l WHERE l.character_id=NEW.character_id AND (EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=l.student_profile_id AND o.variant_id=NEW.variant_id) OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=l.student_profile_id AND g.variant_id=NEW.variant_id)) AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=l.student_profile_id AND r.variant_id=NEW.variant_id))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_UNOWNED_VARIANT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_receipt_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN command_receipts r ON r.command_scope='pinoria.wardrobe.loadout.apply' AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version AND CAST(json_extract(r.result_json,'$.version') AS INTEGER)=l.version AND json_extract(json_extract(r.result_json,'$.slots'),'$."' || NEW.slot || '"')=NEW.variant_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_update_guard BEFORE UPDATE ON pinoria_character_loadout_slots
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_SLOT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_delete_guard BEFORE DELETE ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN command_receipts r ON r.command_scope='pinoria.wardrobe.loadout.apply' AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id WHERE l.character_id=OLD.character_id AND l.version=OLD.loadout_version+1 AND CAST(json_extract(r.result_json,'$.version') AS INTEGER)=l.version)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_SLOT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_equipped_wearable_catalog_guard BEFORE UPDATE OF slot,status ON pinoria_wearable_items WHEN (NEW.slot<>OLD.slot OR NEW.status<>'ACTIVE') AND EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_character_loadout_slots s ON s.variant_id=v.id WHERE v.wearable_id=OLD.id) BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_IN_USE'); END;
CREATE TRIGGER pinoria_equipped_variant_catalog_guard BEFORE UPDATE OF wearable_id,status ON pinoria_wearable_variants WHEN (NEW.wearable_id<>OLD.wearable_id OR NEW.status<>'ACTIVE') AND EXISTS(SELECT 1 FROM pinoria_character_loadout_slots s WHERE s.variant_id=OLD.id) BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_IN_USE'); END;


ALTER TABLE pinoria_manual_wearable_variant_grants ADD COLUMN grant_policy TEXT NOT NULL DEFAULT 'MVP_BOUNDED' CHECK(grant_policy IN ('MVP_BOUNDED','CATALOG_ACTIVE'));
DROP TRIGGER IF EXISTS pinoria_manual_variant_grant_catalog_guard;
CREATE TRIGGER pinoria_manual_variant_grant_catalog_guard BEFORE INSERT ON pinoria_manual_wearable_variant_grants
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE' AND (NEW.grant_policy='CATALOG_ACTIVE' OR (w.rarity='COMMON' AND json_extract(v.metadata_json,'$.wardrobeMvpGrantable')=1)))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_GRANT_NOT_ALLOWED'); END;

CREATE TABLE pinoria_wearable_variant_revocations (
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  revoked_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 240),
  revoked_at TEXT NOT NULL,
  wardrobe_version_before INTEGER NOT NULL CHECK(wardrobe_version_before>=0),
  PRIMARY KEY(student_profile_id,variant_id)
);
CREATE INDEX idx_pinoria_variant_revocations_student ON pinoria_wearable_variant_revocations(student_profile_id,revoked_at,variant_id);
CREATE TRIGGER pinoria_variant_revocation_equipped_guard BEFORE INSERT ON pinoria_wearable_variant_revocations
WHEN EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN pinoria_character_loadout_slots s ON s.character_id=l.character_id WHERE l.student_profile_id=NEW.student_profile_id AND s.variant_id=NEW.variant_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_VARIANT_EQUIPPED'); END;
CREATE TRIGGER pinoria_variant_revocation_ownership_guard BEFORE INSERT ON pinoria_wearable_variant_revocations
WHEN NOT EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.variant_id) AND NOT EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.variant_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_UNOWNED_VARIANT'); END;
CREATE TRIGGER pinoria_variant_revocation_state_guard BEFORE INSERT ON pinoria_wearable_variant_revocations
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

CREATE TRIGGER pinoria_variant_revocation_update_guard BEFORE UPDATE ON pinoria_wearable_variant_revocations BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_REVOCATION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_variant_revocation_delete_guard BEFORE DELETE ON pinoria_wearable_variant_revocations BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_REVOCATION_IMMUTABLE'); END;
