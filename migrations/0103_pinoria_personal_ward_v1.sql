-- PNR-WARD Personal Ward V1: PinoriaSelf-native ownership + BO setup.
-- Keep LF line endings for remote D1 migration compatibility.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_self_ward_variant_ownership (
  pinoria_self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('OWNED','REVOKED')),
  acquisition_provenance TEXT NOT NULL CHECK(acquisition_provenance IN ('STARTER_ONBOARDING','WISH_DRAW','MVP_SEED','STAFF_GRANT')),
  source_reference TEXT NOT NULL CHECK(length(trim(source_reference)) BETWEEN 1 AND 160),
  granted_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  acquired_at TEXT NOT NULL,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  revoked_at TEXT,
  revoke_reason TEXT,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  PRIMARY KEY(pinoria_self_id,variant_id),
  CHECK((acquisition_provenance='WISH_DRAW') OR granted_by_user_id IS NOT NULL),
  CHECK((status='OWNED' AND revoked_by_user_id IS NULL AND revoked_at IS NULL AND revoke_reason IS NULL)
    OR (status='REVOKED' AND revoked_by_user_id IS NOT NULL AND revoked_at IS NOT NULL AND length(trim(revoke_reason)) BETWEEN 1 AND 240))
);
CREATE INDEX idx_pinoria_self_ward_variant_status ON pinoria_self_ward_variant_ownership(pinoria_self_id,status,variant_id);
CREATE TRIGGER pinoria_self_ward_variant_insert_guard BEFORE INSERT ON pinoria_self_ward_variant_ownership
WHEN NOT EXISTS(SELECT 1 FROM pinoria_selfs ps WHERE ps.id=NEW.pinoria_self_id AND ps.status='ACTIVE')
  OR NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_CATALOG_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_self_ward_variant_update_guard BEFORE UPDATE ON pinoria_self_ward_variant_ownership
WHEN NEW.pinoria_self_id<>OLD.pinoria_self_id OR NEW.variant_id<>OLD.variant_id OR NEW.acquisition_provenance<>OLD.acquisition_provenance
  OR NEW.source_reference<>OLD.source_reference OR COALESCE(NEW.granted_by_user_id,'')<>COALESCE(OLD.granted_by_user_id,'') OR NEW.acquired_at<>OLD.acquired_at
  OR NEW.version<>OLD.version+1 OR NOT ((OLD.status='OWNED' AND NEW.status='REVOKED') OR (OLD.status='REVOKED' AND NEW.status='OWNED'))
BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_OWNERSHIP_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_ward_variant_delete_guard BEFORE DELETE ON pinoria_self_ward_variant_ownership BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_OWNERSHIP_IMMUTABLE'); END;

CREATE TABLE pinoria_self_ward_variant_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  pinoria_self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('GRANT','REVOKE','RESTORE')),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  source_reference TEXT,
  reason TEXT,
  resulting_version INTEGER NOT NULL CHECK(resulting_version>0),
  occurred_at TEXT NOT NULL
);
CREATE INDEX idx_pinoria_self_ward_variant_events ON pinoria_self_ward_variant_events(pinoria_self_id,variant_id,occurred_at,id);
CREATE TRIGGER pinoria_self_ward_variant_event_update_guard BEFORE UPDATE ON pinoria_self_ward_variant_events BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_ward_variant_event_delete_guard BEFORE DELETE ON pinoria_self_ward_variant_events BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_EVENT_IMMUTABLE'); END;

INSERT OR IGNORE INTO pinoria_self_ward_variant_ownership(pinoria_self_id,variant_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version)
SELECT pinoria_self_id,variant_id,'OWNED','STARTER_ONBOARDING',source_reference,granted_by_user_id,granted_at,granted_at,1 FROM pinoria_self_wearable_variant_grants;
INSERT OR IGNORE INTO pinoria_self_ward_variant_ownership(pinoria_self_id,variant_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version)
SELECT ps.id,o.variant_id,'OWNED','WISH_DRAW',o.source_draw_id,NULL,o.acquired_at,o.acquired_at,1
FROM pinoria_student_wearable_variants o JOIN person_student_profile_links l ON l.student_profile_id=o.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id;
INSERT OR IGNORE INTO pinoria_self_ward_variant_ownership(pinoria_self_id,variant_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version)
SELECT ps.id,g.variant_id,'OWNED',g.acquisition_provenance,g.source_reference,g.granted_by_user_id,g.granted_at,g.granted_at,1
FROM pinoria_manual_wearable_variant_grants g JOIN person_student_profile_links l ON l.student_profile_id=g.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id;
UPDATE pinoria_self_ward_variant_ownership
SET status='REVOKED',revoked_by_user_id=(SELECT r.revoked_by_user_id FROM pinoria_wearable_variant_revocations r JOIN person_student_profile_links l ON l.student_profile_id=r.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=pinoria_self_ward_variant_ownership.pinoria_self_id AND r.variant_id=pinoria_self_ward_variant_ownership.variant_id),
    revoked_at=(SELECT r.revoked_at FROM pinoria_wearable_variant_revocations r JOIN person_student_profile_links l ON l.student_profile_id=r.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=pinoria_self_ward_variant_ownership.pinoria_self_id AND r.variant_id=pinoria_self_ward_variant_ownership.variant_id),
    revoke_reason=(SELECT r.reason FROM pinoria_wearable_variant_revocations r JOIN person_student_profile_links l ON l.student_profile_id=r.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=pinoria_self_ward_variant_ownership.pinoria_self_id AND r.variant_id=pinoria_self_ward_variant_ownership.variant_id),
    updated_at=(SELECT r.revoked_at FROM pinoria_wearable_variant_revocations r JOIN person_student_profile_links l ON l.student_profile_id=r.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=pinoria_self_ward_variant_ownership.pinoria_self_id AND r.variant_id=pinoria_self_ward_variant_ownership.variant_id),version=2
WHERE EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r JOIN person_student_profile_links l ON l.student_profile_id=r.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=pinoria_self_ward_variant_ownership.pinoria_self_id AND r.variant_id=pinoria_self_ward_variant_ownership.variant_id);

CREATE TRIGGER pinoria_self_starter_ward_mirror AFTER INSERT ON pinoria_self_wearable_variant_grants
BEGIN
  INSERT OR IGNORE INTO pinoria_self_ward_variant_ownership(pinoria_self_id,variant_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version)
  VALUES(NEW.pinoria_self_id,NEW.variant_id,'OWNED','STARTER_ONBOARDING',NEW.source_reference,NEW.granted_by_user_id,NEW.granted_at,NEW.granted_at,1);
END;
CREATE TRIGGER pinoria_student_wish_ward_mirror AFTER INSERT ON pinoria_student_wearable_variants
BEGIN
  INSERT OR IGNORE INTO pinoria_self_ward_variant_ownership(pinoria_self_id,variant_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version)
  SELECT ps.id,NEW.variant_id,'OWNED','WISH_DRAW',NEW.source_draw_id,NULL,NEW.acquired_at,NEW.acquired_at,1 FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE l.student_profile_id=NEW.student_profile_id;
END;
CREATE TRIGGER pinoria_student_manual_ward_mirror AFTER INSERT ON pinoria_manual_wearable_variant_grants
BEGIN
  INSERT OR IGNORE INTO pinoria_self_ward_variant_ownership(pinoria_self_id,variant_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version)
  SELECT ps.id,NEW.variant_id,'OWNED',NEW.acquisition_provenance,NEW.source_reference,NEW.granted_by_user_id,NEW.granted_at,NEW.granted_at,1 FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE l.student_profile_id=NEW.student_profile_id;
END;
CREATE TRIGGER pinoria_student_revocation_ward_mirror AFTER INSERT ON pinoria_wearable_variant_revocations
BEGIN
  UPDATE pinoria_self_ward_variant_ownership
  SET status='REVOKED',revoked_by_user_id=NEW.revoked_by_user_id,revoked_at=NEW.revoked_at,revoke_reason=NEW.reason,updated_at=NEW.revoked_at,version=version+1
  WHERE variant_id=NEW.variant_id AND status='OWNED' AND pinoria_self_id=(SELECT ps.id FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE l.student_profile_id=NEW.student_profile_id);
END;

CREATE TABLE pinoria_self_relic_ownership (
  pinoria_self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  relic_id TEXT NOT NULL REFERENCES pinoria_relics(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('OWNED','REVOKED')),
  acquisition_provenance TEXT NOT NULL CHECK(acquisition_provenance IN ('SPECIALTY_REWARD','STAFF_GRANT')),
  source_reference TEXT NOT NULL CHECK(length(trim(source_reference)) BETWEEN 1 AND 160),
  granted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  acquired_at TEXT NOT NULL,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  revoked_at TEXT,
  revoke_reason TEXT,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  PRIMARY KEY(pinoria_self_id,relic_id),
  CHECK((status='OWNED' AND revoked_by_user_id IS NULL AND revoked_at IS NULL AND revoke_reason IS NULL)
    OR (status='REVOKED' AND revoked_by_user_id IS NOT NULL AND revoked_at IS NOT NULL AND length(trim(revoke_reason)) BETWEEN 1 AND 240))
);
CREATE INDEX idx_pinoria_self_relic_status ON pinoria_self_relic_ownership(pinoria_self_id,status,relic_id);
CREATE TRIGGER pinoria_self_relic_insert_guard BEFORE INSERT ON pinoria_self_relic_ownership
WHEN NOT EXISTS(SELECT 1 FROM pinoria_selfs ps WHERE ps.id=NEW.pinoria_self_id AND ps.status='ACTIVE') OR NOT EXISTS(SELECT 1 FROM pinoria_relics r WHERE r.id=NEW.relic_id AND r.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_CATALOG_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_self_relic_update_guard BEFORE UPDATE ON pinoria_self_relic_ownership
WHEN NEW.pinoria_self_id<>OLD.pinoria_self_id OR NEW.relic_id<>OLD.relic_id OR NEW.acquisition_provenance<>OLD.acquisition_provenance OR NEW.source_reference<>OLD.source_reference
  OR NEW.granted_by_user_id<>OLD.granted_by_user_id OR NEW.acquired_at<>OLD.acquired_at OR NEW.version<>OLD.version+1
  OR NOT ((OLD.status='OWNED' AND NEW.status='REVOKED') OR (OLD.status='REVOKED' AND NEW.status='OWNED'))
BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_OWNERSHIP_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_relic_delete_guard BEFORE DELETE ON pinoria_self_relic_ownership BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_OWNERSHIP_IMMUTABLE'); END;

CREATE TABLE pinoria_self_relic_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  pinoria_self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  relic_id TEXT NOT NULL REFERENCES pinoria_relics(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('GRANT','REVOKE','RESTORE')),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  source_reference TEXT,
  reason TEXT,
  resulting_version INTEGER NOT NULL CHECK(resulting_version>0),
  occurred_at TEXT NOT NULL
);
CREATE INDEX idx_pinoria_self_relic_events ON pinoria_self_relic_events(pinoria_self_id,relic_id,occurred_at,id);
CREATE TRIGGER pinoria_self_relic_event_update_guard BEFORE UPDATE ON pinoria_self_relic_events BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_relic_event_delete_guard BEFORE DELETE ON pinoria_self_relic_events BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_EVENT_IMMUTABLE'); END;

INSERT OR IGNORE INTO pinoria_self_relic_ownership(pinoria_self_id,relic_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version)
SELECT ps.id,g.pinoria_relic_id,'OWNED','SPECIALTY_REWARD',g.specialty_completion_id,g.granted_by_user_id,g.granted_at,g.granted_at,1
FROM pinoria_student_relic_grants g JOIN person_student_profile_links l ON l.student_profile_id=g.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id;
CREATE TRIGGER pinoria_student_relic_ward_mirror AFTER INSERT ON pinoria_student_relic_grants
BEGIN
  INSERT OR IGNORE INTO pinoria_self_relic_ownership(pinoria_self_id,relic_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version)
  SELECT ps.id,NEW.pinoria_relic_id,'OWNED','SPECIALTY_REWARD',NEW.specialty_completion_id,NEW.granted_by_user_id,NEW.granted_at,NEW.granted_at,1 FROM person_student_profile_links l JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE l.student_profile_id=NEW.student_profile_id;
END;

CREATE TABLE pinoria_character_relic_loadouts (
  character_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_characters(id) ON DELETE RESTRICT,
  pinoria_self_id TEXT NOT NULL UNIQUE REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  last_command_key_hash TEXT NOT NULL CHECK(length(last_command_key_hash)=64 AND last_command_key_hash=lower(last_command_key_hash)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TRIGGER pinoria_character_relic_loadout_insert_guard BEFORE INSERT ON pinoria_character_relic_loadouts
WHEN NOT EXISTS(SELECT 1 FROM pinoria_characters c JOIN pinoria_selfs ps ON ps.id=c.pinoria_self_id WHERE c.id=NEW.character_id AND c.pinoria_self_id=NEW.pinoria_self_id AND ps.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_CHARACTER_MISMATCH'); END;
CREATE TRIGGER pinoria_character_relic_loadout_update_guard BEFORE UPDATE ON pinoria_character_relic_loadouts
WHEN NEW.character_id<>OLD.character_id OR NEW.pinoria_self_id<>OLD.pinoria_self_id OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1
BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_LOADOUT_IMMUTABLE_IDENTITY'); END;
CREATE TRIGGER pinoria_character_relic_loadout_delete_guard BEFORE DELETE ON pinoria_character_relic_loadouts BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_LOADOUT_IMMUTABLE'); END;

CREATE TABLE pinoria_character_relic_loadout_slots (
  character_id TEXT NOT NULL REFERENCES pinoria_character_relic_loadouts(character_id) ON DELETE RESTRICT,
  slot_index INTEGER NOT NULL CHECK(slot_index BETWEEN 1 AND 8), relic_id TEXT NOT NULL REFERENCES pinoria_relics(id) ON DELETE RESTRICT,
  loadout_version INTEGER NOT NULL CHECK(loadout_version>0), PRIMARY KEY(character_id,slot_index), UNIQUE(character_id,relic_id)
);
CREATE INDEX idx_pinoria_character_relic_slots_relic ON pinoria_character_relic_loadout_slots(relic_id,character_id);
CREATE TRIGGER pinoria_character_relic_slot_version_guard BEFORE INSERT ON pinoria_character_relic_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_relic_loadouts l WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_character_relic_slot_catalog_guard BEFORE INSERT ON pinoria_character_relic_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_relics r WHERE r.id=NEW.relic_id AND r.status='ACTIVE') BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_CATALOG_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_relic_slot_ownership_guard BEFORE INSERT ON pinoria_character_relic_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_relic_loadouts l JOIN pinoria_self_relic_ownership o ON o.pinoria_self_id=l.pinoria_self_id AND o.relic_id=NEW.relic_id AND o.status='OWNED' WHERE l.character_id=NEW.character_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_UNOWNED_ITEM'); END;
CREATE TRIGGER pinoria_character_relic_slot_receipt_guard BEFORE INSERT ON pinoria_character_relic_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_relic_loadouts l JOIN command_receipts r ON r.command_scope='pinoria.ward.subject.setup.apply' AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version AND CAST(json_extract(r.result_json,'$.relic.version') AS INTEGER)=l.version AND json_extract(json_extract(r.result_json,'$.relic.slots'),'$."' || NEW.slot_index || '"')=NEW.relic_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_character_relic_slot_update_guard BEFORE UPDATE ON pinoria_character_relic_loadout_slots BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_LOADOUT_SLOT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_character_relic_slot_delete_guard BEFORE DELETE ON pinoria_character_relic_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_relic_loadouts l JOIN command_receipts r ON r.command_scope='pinoria.ward.subject.setup.apply' AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id WHERE l.character_id=OLD.character_id AND l.version=OLD.loadout_version+1)
BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_LOADOUT_SLOT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_equipped_relic_catalog_guard BEFORE UPDATE OF status ON pinoria_relics
WHEN NEW.status<>'ACTIVE' AND EXISTS(SELECT 1 FROM pinoria_character_relic_loadout_slots s WHERE s.relic_id=OLD.id) BEGIN SELECT RAISE(ABORT,'PINORIA_PERSONAL_WARD_CATALOG_IN_USE'); END;

DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_ownership_guard;
CREATE TRIGGER pinoria_character_loadout_slot_ownership_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l WHERE l.character_id=NEW.character_id AND ((l.pinoria_self_id IS NOT NULL AND EXISTS(SELECT 1 FROM pinoria_self_ward_variant_ownership o WHERE o.pinoria_self_id=l.pinoria_self_id AND o.variant_id=NEW.variant_id AND o.status='OWNED')) OR (l.student_profile_id IS NOT NULL AND (EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=l.student_profile_id AND o.variant_id=NEW.variant_id) OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=l.student_profile_id AND g.variant_id=NEW.variant_id)) AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=l.student_profile_id AND r.variant_id=NEW.variant_id))))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_UNOWNED_VARIANT'); END;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_receipt_guard;
CREATE TRIGGER pinoria_character_loadout_slot_receipt_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN command_receipts r ON r.command_scope IN ('pinoria.wardrobe.loadout.apply','pinoria.onboarding.commit','pinoria.ward.subject.setup.apply') AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version AND CAST(COALESCE(json_extract(r.result_json,'$.version'),json_extract(r.result_json,'$.character.version')) AS INTEGER)=l.version AND COALESCE(json_extract(json_extract(r.result_json,'$.slots'),'$."' || NEW.slot || '"'),json_extract(json_extract(r.result_json,'$.character.slots'),'$."' || NEW.slot || '"'))=NEW.variant_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_delete_guard;
CREATE TRIGGER pinoria_character_loadout_slot_delete_guard BEFORE DELETE ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN command_receipts r ON r.command_scope IN ('pinoria.wardrobe.loadout.apply','pinoria.onboarding.commit','pinoria.ward.subject.setup.apply') AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id WHERE l.character_id=OLD.character_id AND l.version=OLD.loadout_version+1)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_SLOT_IMMUTABLE'); END;
