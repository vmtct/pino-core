-- PNR-ONB: Pinoria Starter Onboarding Ceremony + PinoriaSelf character/loadout neutralization.
-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

-- Ward Set WEBM is presentation enhancement only. ACTIVE still requires at least one
-- ACTIVE member; onboarding adds stricter Starter compatibility separately.
DROP TRIGGER IF EXISTS pinoria_ward_set_publish_guard;
CREATE TRIGGER pinoria_ward_set_publish_guard
BEFORE UPDATE OF status,webm_asset_key ON pinoria_ward_sets
WHEN NEW.status='ACTIVE' AND (
  NOT EXISTS(SELECT 1 FROM pinoria_ward_set_members m WHERE m.set_id=NEW.id)
  OR EXISTS(
    SELECT 1 FROM pinoria_ward_set_members m
    JOIN pinoria_wearable_variants v ON v.id=m.variant_id
    WHERE m.set_id=NEW.id AND v.status<>'ACTIVE'
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SET_PUBLISH_INVALID'); END;

-- Character identity becomes PinoriaSelf-capable. Learner columns remain nullable
-- compatibility fields so existing learner-only paths can converge incrementally.
DROP TRIGGER IF EXISTS pinoria_character_delete_guard;
DROP TRIGGER IF EXISTS pinoria_character_self_insert_guard;
DROP TRIGGER IF EXISTS pinoria_character_self_update_guard;
CREATE TABLE pinoria_characters_v0100 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT UNIQUE REFERENCES student_profiles(id) ON DELETE RESTRICT,
  source_preset_id TEXT REFERENCES pinoria_character_presets(id) ON DELETE RESTRICT,
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  pinoria_self_id TEXT UNIQUE REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  CHECK(student_profile_id IS NOT NULL OR pinoria_self_id IS NOT NULL)
);
INSERT INTO pinoria_characters_v0100(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version,pinoria_self_id)
SELECT id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version,pinoria_self_id
FROM pinoria_characters;
-- Preserve learner loadouts before replacing their referenced character parent.
-- D1 migration runner keeps foreign_keys=ON inside its transaction.

CREATE TEMP TABLE pap722_saved_house_projection AS SELECT * FROM pinoria_house_projection_stream;
CREATE TEMP TABLE pap722_saved_house_events AS SELECT * FROM pinoria_house_events;
DROP TABLE pinoria_house_projection_stream;
DROP TABLE pinoria_house_events;
CREATE TEMP TABLE pap722_saved_slots AS SELECT * FROM pinoria_character_loadout_slots;
DROP TABLE pinoria_character_loadout_slots;
CREATE TEMP TABLE pap722_saved_loadouts AS SELECT * FROM pinoria_character_loadouts;
DROP TABLE pinoria_character_loadouts;
DROP TABLE pinoria_characters;
ALTER TABLE pinoria_characters_v0100 RENAME TO pinoria_characters;
CREATE UNIQUE INDEX idx_pinoria_characters_self ON pinoria_characters(pinoria_self_id) WHERE pinoria_self_id IS NOT NULL;
CREATE TABLE pinoria_house_events (sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,event_type TEXT NOT NULL CHECK(event_type IN ('ARRIVAL','DEPARTURE')),student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,character_id TEXT NOT NULL REFERENCES pinoria_characters(id) ON DELETE RESTRICT,occurred_at TEXT NOT NULL,payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),created_at TEXT NOT NULL);
INSERT INTO pinoria_house_events SELECT * FROM pap722_saved_house_events;
DROP TABLE pap722_saved_house_events;
CREATE UNIQUE INDEX idx_pinoria_house_events_visit_type ON pinoria_house_events(visit_id,event_type);
CREATE INDEX idx_pinoria_house_events_center_cursor ON pinoria_house_events(center_id,sequence);
CREATE TRIGGER pinoria_house_event_immutable BEFORE UPDATE ON pinoria_house_events BEGIN SELECT RAISE(ABORT,'PINORIA_HOUSE_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_house_event_delete_guard BEFORE DELETE ON pinoria_house_events BEGIN SELECT RAISE(ABORT,'PINORIA_HOUSE_EVENT_IMMUTABLE'); END;
CREATE TABLE pinoria_house_projection_stream (sequence INTEGER PRIMARY KEY AUTOINCREMENT,center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,stream_kind TEXT NOT NULL CHECK(stream_kind IN ('HOUSE_EVENT','RECONCILE_REQUIRED')),house_event_id TEXT REFERENCES pinoria_house_events(id) ON DELETE RESTRICT,student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,character_id TEXT NOT NULL REFERENCES pinoria_characters(id) ON DELETE RESTRICT,occurred_at TEXT NOT NULL,payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),created_at TEXT NOT NULL,CHECK((stream_kind='HOUSE_EVENT' AND house_event_id IS NOT NULL) OR (stream_kind='RECONCILE_REQUIRED' AND house_event_id IS NULL)));
INSERT INTO pinoria_house_projection_stream SELECT * FROM pap722_saved_house_projection;
DROP TABLE pap722_saved_house_projection;
CREATE UNIQUE INDEX idx_pinoria_house_projection_event ON pinoria_house_projection_stream(house_event_id) WHERE house_event_id IS NOT NULL;
CREATE INDEX idx_pinoria_house_projection_center_cursor ON pinoria_house_projection_stream(center_id,sequence);

CREATE TRIGGER pinoria_presence_legacy_house_event_bridge
AFTER INSERT ON pinoria_house_events
WHEN COALESCE((SELECT enabled FROM pinoria_presence_legacy_bridge WHERE singleton=1),0)=1
BEGIN
  INSERT INTO persons(id,created_at,updated_at,version)
  SELECT
    substr(NEW.student_profile_id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(NEW.student_profile_id,36,1)) % 16)+1,1),
    NEW.created_at,NEW.created_at,1
  WHERE NOT EXISTS (
    SELECT 1 FROM person_student_profile_links WHERE student_profile_id=NEW.student_profile_id
  );

  INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at)
  SELECT
    NEW.student_profile_id,
    substr(NEW.student_profile_id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(NEW.student_profile_id,36,1)) % 16)+1,1),
    'MIGRATION_STUDENT_COMPAT',
    NEW.created_at
  WHERE NOT EXISTS (
    SELECT 1 FROM person_student_profile_links WHERE student_profile_id=NEW.student_profile_id
  );

  INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version)
  SELECT
    substr(NEW.student_profile_id,1,35) || substr('0123456789abcdef',((instr('0123456789abcdef',substr(NEW.student_profile_id,36,1))+1) % 16)+1,1),
    l.person_id,'ACTIVE',NEW.created_at,NEW.created_at,1
  FROM person_student_profile_links l
  WHERE l.student_profile_id=NEW.student_profile_id
    AND NOT EXISTS (SELECT 1 FROM pinoria_selfs ps WHERE ps.person_id=l.person_id);

  INSERT INTO pinoria_presence_events(
    id,center_id,event_type,actor_type,source_type,source_id,pinoria_self_id,occurred_at,payload_json,created_at
  )
  SELECT NEW.id,NEW.center_id,NEW.event_type,'LEARNER','STUDENT_VISIT',NEW.visit_id,ps.id,NEW.occurred_at,NEW.payload_json,NEW.created_at
  FROM person_student_profile_links l
  JOIN pinoria_selfs ps ON ps.person_id=l.person_id
  WHERE l.student_profile_id=NEW.student_profile_id
    AND NOT (
      EXISTS(
        SELECT 1 FROM student_visits v
        JOIN person_student_profile_links spl ON spl.student_profile_id=v.student_profile_id
        JOIN pinoria_selfs sps ON sps.person_id=spl.person_id
        WHERE sps.id=ps.id AND v.center_id=NEW.center_id AND v.checked_out_at IS NULL AND v.id<>NEW.visit_id
      )
      OR EXISTS(
        SELECT 1 FROM workforce_timekeeping_sessions t
        JOIN person_staff_member_links wpl ON wpl.staff_member_id=t.staff_member_id
        JOIN pinoria_selfs wps ON wps.person_id=wpl.person_id
        WHERE wps.id=ps.id AND t.center_id=NEW.center_id AND t.status='OPEN'
      )
    );

  INSERT INTO pinoria_presence_projection_stream(
    center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at
  )
  SELECT center_id,'PRESENCE_EVENT',id,pinoria_self_id,source_type,source_id,occurred_at,created_at
  FROM pinoria_presence_events
  WHERE id=NEW.id;

  INSERT INTO pinoria_presence_projection_stream(
    center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at
  )
  SELECT NEW.center_id,'RECONCILE_REQUIRED',NULL,ps.id,'STUDENT_VISIT',NEW.visit_id,NEW.occurred_at,NEW.created_at
  FROM person_student_profile_links l
  JOIN pinoria_selfs ps ON ps.person_id=l.person_id
  WHERE l.student_profile_id=NEW.student_profile_id
    AND NOT EXISTS(SELECT 1 FROM pinoria_presence_events WHERE id=NEW.id)
    AND (
      EXISTS(
        SELECT 1 FROM student_visits v
        JOIN person_student_profile_links spl ON spl.student_profile_id=v.student_profile_id
        JOIN pinoria_selfs sps ON sps.person_id=spl.person_id
        WHERE sps.id=ps.id AND v.center_id=NEW.center_id AND v.checked_out_at IS NULL AND v.id<>NEW.visit_id
      )
      OR EXISTS(
        SELECT 1 FROM workforce_timekeeping_sessions t
        JOIN person_staff_member_links wpl ON wpl.staff_member_id=t.staff_member_id
        JOIN pinoria_selfs wps ON wps.person_id=wpl.person_id
        WHERE wps.id=ps.id AND t.center_id=NEW.center_id AND t.status='OPEN'
      )
    );
END;
CREATE TRIGGER pinoria_house_projection_stream_update_guard BEFORE UPDATE ON pinoria_house_projection_stream BEGIN SELECT RAISE(ABORT,'PINORIA_HOUSE_PROJECTION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_house_projection_stream_delete_guard BEFORE DELETE ON pinoria_house_projection_stream BEGIN SELECT RAISE(ABORT,'PINORIA_HOUSE_PROJECTION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_character_delete_guard BEFORE DELETE ON pinoria_characters
BEGIN SELECT RAISE(ABORT,'PINORIA_CHARACTER_IMMUTABLE'); END;
CREATE TRIGGER pinoria_character_self_insert_guard
BEFORE INSERT ON pinoria_characters
WHEN NEW.pinoria_self_id IS NOT NULL AND NEW.student_profile_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM pinoria_selfs ps
  JOIN person_student_profile_links l ON l.person_id=ps.person_id
  WHERE ps.id=NEW.pinoria_self_id AND l.student_profile_id=NEW.student_profile_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_CHARACTER_SELF_IDENTITY_MISMATCH'); END;
CREATE TRIGGER pinoria_character_self_update_guard
BEFORE UPDATE OF pinoria_self_id,student_profile_id ON pinoria_characters
WHEN NEW.pinoria_self_id IS NOT NULL AND NEW.student_profile_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM pinoria_selfs ps
  JOIN person_student_profile_links l ON l.person_id=ps.person_id
  WHERE ps.id=NEW.pinoria_self_id AND l.student_profile_id=NEW.student_profile_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_CHARACTER_SELF_IDENTITY_MISMATCH'); END;

-- Generic Self-owned starter inventory. Existing learner Wish/manual ownership remains
-- readable compatibility authority; Student onboarding mirrors into the legacy manual table.
CREATE TABLE pinoria_self_wearable_variant_grants (
  pinoria_self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  acquisition_provenance TEXT NOT NULL CHECK(acquisition_provenance='STARTER_ONBOARDING'),
  source_reference TEXT NOT NULL CHECK(length(trim(source_reference)) BETWEEN 1 AND 160),
  granted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  PRIMARY KEY(pinoria_self_id,variant_id)
);
CREATE INDEX idx_pinoria_self_variant_grants_self
  ON pinoria_self_wearable_variant_grants(pinoria_self_id,granted_at,variant_id);
CREATE TRIGGER pinoria_self_variant_grant_catalog_guard
BEFORE INSERT ON pinoria_self_wearable_variant_grants
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v
  JOIN pinoria_wearable_items w ON w.id=v.wearable_id
  WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_self_variant_grant_update_guard BEFORE UPDATE ON pinoria_self_wearable_variant_grants
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_WARD_GRANT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_variant_grant_delete_guard BEFORE DELETE ON pinoria_self_wearable_variant_grants
BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_WARD_GRANT_IMMUTABLE'); END;

-- Loadout identity now admits Staff-only Self while preserving learner compatibility.
DROP TRIGGER IF EXISTS pinoria_character_loadout_character_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_insert_learner_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_update_identity_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_update_learner_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_delete_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_version_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_learner_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_catalog_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_compatibility_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_ownership_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_receipt_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_update_guard;
DROP TRIGGER IF EXISTS pinoria_character_loadout_slot_delete_guard;

CREATE TABLE pinoria_character_loadouts_v0100 (
  character_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_characters(id) ON DELETE RESTRICT,
  student_profile_id TEXT UNIQUE REFERENCES student_profiles(id) ON DELETE RESTRICT,
  pinoria_self_id TEXT UNIQUE REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  last_command_key_hash TEXT NOT NULL CHECK(length(last_command_key_hash)=64 AND last_command_key_hash=lower(last_command_key_hash)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(student_profile_id IS NOT NULL OR pinoria_self_id IS NOT NULL)
);
INSERT INTO pinoria_character_loadouts_v0100(character_id,student_profile_id,pinoria_self_id,last_command_key_hash,version,created_at,updated_at)
SELECT l.character_id,l.student_profile_id,c.pinoria_self_id,l.last_command_key_hash,l.version,l.created_at,l.updated_at
FROM pap722_saved_loadouts l
JOIN pinoria_characters c ON c.id=l.character_id;
DROP TABLE pap722_saved_loadouts;
ALTER TABLE pinoria_character_loadouts_v0100 RENAME TO pinoria_character_loadouts;
CREATE TABLE pinoria_character_loadout_slots (
  character_id TEXT NOT NULL REFERENCES pinoria_character_loadouts(character_id) ON DELETE RESTRICT,
  slot TEXT NOT NULL CHECK(slot IN ('HEAD/HAIR','FACE','HEADWEAR','OUTFIT','BACK','AURA_BACK','AURA_GROUND','PATH_MARK')),
  variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  loadout_version INTEGER NOT NULL CHECK(loadout_version>0),
  PRIMARY KEY(character_id,slot)
);
INSERT INTO pinoria_character_loadout_slots(character_id,slot,variant_id,loadout_version)
SELECT character_id,slot,variant_id,loadout_version FROM pap722_saved_slots;
DROP TABLE pap722_saved_slots;
CREATE INDEX idx_pinoria_character_loadout_slots_variant ON pinoria_character_loadout_slots(variant_id,character_id);

CREATE TRIGGER pinoria_character_loadout_character_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_characters c
  WHERE c.id=NEW.character_id
    AND (NEW.student_profile_id IS NULL OR c.student_profile_id=NEW.student_profile_id)
    AND (NEW.pinoria_self_id IS NULL OR c.pinoria_self_id=NEW.pinoria_self_id)
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CHARACTER_MISMATCH'); END;
CREATE TRIGGER pinoria_character_loadout_insert_subject_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NOT (
  (NEW.student_profile_id IS NOT NULL AND EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE'))
  OR (NEW.student_profile_id IS NULL AND NEW.pinoria_self_id IS NOT NULL AND EXISTS(SELECT 1 FROM pinoria_selfs ps WHERE ps.id=NEW.pinoria_self_id AND ps.status='ACTIVE'))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_SUBJECT_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_update_identity_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NEW.character_id<>OLD.character_id
  OR COALESCE(NEW.student_profile_id,'')<>COALESCE(OLD.student_profile_id,'')
  OR COALESCE(NEW.pinoria_self_id,'')<>COALESCE(OLD.pinoria_self_id,'')
  OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_IMMUTABLE_IDENTITY'); END;
CREATE TRIGGER pinoria_character_loadout_update_subject_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NOT (
  (NEW.student_profile_id IS NOT NULL AND EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE'))
  OR (NEW.student_profile_id IS NULL AND NEW.pinoria_self_id IS NOT NULL AND EXISTS(SELECT 1 FROM pinoria_selfs ps WHERE ps.id=NEW.pinoria_self_id AND ps.status='ACTIVE'))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_SUBJECT_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_update_learner_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NOT EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LEARNER_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_delete_guard BEFORE DELETE ON pinoria_character_loadouts
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_character_loadout_slot_version_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_subject_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_character_loadouts l
  WHERE l.character_id=NEW.character_id AND (
    (l.student_profile_id IS NOT NULL AND EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=l.student_profile_id AND s.status='ACTIVE'))
    OR (l.student_profile_id IS NULL AND l.pinoria_self_id IS NOT NULL AND EXISTS(SELECT 1 FROM pinoria_selfs ps WHERE ps.id=l.pinoria_self_id AND ps.status='ACTIVE'))
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_SUBJECT_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_catalog_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.variant_id AND v.status='ACTIVE' AND w.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_UNAVAILABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_compatibility_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.variant_id AND (w.slot=NEW.slot OR (w.slot='WINGS' AND NEW.slot='BACK')))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_SLOT_MISMATCH'); END;
CREATE TRIGGER pinoria_character_loadout_slot_ownership_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_character_loadouts l
  WHERE l.character_id=NEW.character_id AND (
    (l.pinoria_self_id IS NOT NULL AND EXISTS(
      SELECT 1 FROM pinoria_self_wearable_variant_grants sg
      WHERE sg.pinoria_self_id=l.pinoria_self_id AND sg.variant_id=NEW.variant_id
    ))
    OR (l.student_profile_id IS NOT NULL AND (
      EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=l.student_profile_id AND o.variant_id=NEW.variant_id)
      OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=l.student_profile_id AND g.variant_id=NEW.variant_id)
    ) AND NOT EXISTS(
      SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=l.student_profile_id AND r.variant_id=NEW.variant_id
    ))
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_UNOWNED_VARIANT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_receipt_guard BEFORE INSERT ON pinoria_character_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_character_loadouts l
  JOIN command_receipts r ON r.command_scope IN ('pinoria.wardrobe.loadout.apply','pinoria.onboarding.commit')
    AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id
  WHERE l.character_id=NEW.character_id AND l.version=NEW.loadout_version
    AND CAST(json_extract(r.result_json,'$.version') AS INTEGER)=l.version
    AND json_extract(json_extract(r.result_json,'$.slots'),'$."' || NEW.slot || '"')=NEW.variant_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_STATE_CONFLICT'); END;
CREATE TRIGGER pinoria_character_loadout_slot_update_guard BEFORE UPDATE ON pinoria_character_loadout_slots
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_SLOT_IMMUTABLE'); END;
CREATE TRIGGER pinoria_character_loadout_slot_delete_guard BEFORE DELETE ON pinoria_character_loadout_slots
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_character_loadouts l
  JOIN command_receipts r ON r.command_scope IN ('pinoria.wardrobe.loadout.apply','pinoria.onboarding.commit')
    AND r.idempotency_key_hash=l.last_command_key_hash AND r.subject_id=l.character_id
  WHERE l.character_id=OLD.character_id AND l.version=OLD.loadout_version+1
    AND CAST(json_extract(r.result_json,'$.version') AS INTEGER)=l.version
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_SLOT_IMMUTABLE'); END;

-- Starter eligibility is an explicit capability on a reusable Ward Set.
CREATE TABLE pinoria_onboarding_set_bindings (
  set_id TEXT PRIMARY KEY NOT NULL REFERENCES pinoria_ward_sets(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('ENABLED','DISABLED')),
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE TABLE pinoria_onboarding_grants (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  pinoria_self_id TEXT NOT NULL REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  attempt INTEGER NOT NULL CHECK(attempt>0),
  status TEXT NOT NULL CHECK(status IN ('AVAILABLE','CONSUMED','REVOKED')),
  reason TEXT NOT NULL CHECK(reason IN ('INITIAL','MANUAL_RERUN')),
  granted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  consumed_at TEXT,
  revoked_at TEXT,
  UNIQUE(pinoria_self_id,attempt),
  CHECK((status='AVAILABLE' AND consumed_at IS NULL AND revoked_at IS NULL)
    OR (status='CONSUMED' AND consumed_at IS NOT NULL AND revoked_at IS NULL)
    OR (status='REVOKED' AND consumed_at IS NULL AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX idx_pinoria_onboarding_one_available
  ON pinoria_onboarding_grants(pinoria_self_id) WHERE status='AVAILABLE';
CREATE INDEX idx_pinoria_onboarding_grant_history
  ON pinoria_onboarding_grants(pinoria_self_id,attempt DESC);

CREATE TABLE pinoria_onboarding_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  grant_id TEXT NOT NULL REFERENCES pinoria_onboarding_grants(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  selected_set_id TEXT REFERENCES pinoria_ward_sets(id) ON DELETE RESTRICT,
  selected_set_version INTEGER CHECK(selected_set_version IS NULL OR selected_set_version>0),
  status TEXT NOT NULL CHECK(status IN ('OPEN','COMMITTED','CANCELLED','EXPIRED')),
  opened_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  opened_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  character_id TEXT REFERENCES pinoria_characters(id) ON DELETE RESTRICT,
  presentation_id TEXT,
  committed_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((selected_set_id IS NULL AND selected_set_version IS NULL) OR (selected_set_id IS NOT NULL AND selected_set_version IS NOT NULL)),
  CHECK((status='COMMITTED' AND character_id IS NOT NULL AND presentation_id IS NOT NULL AND committed_at IS NOT NULL)
    OR (status<>'COMMITTED' AND character_id IS NULL AND presentation_id IS NULL AND committed_at IS NULL))
);
CREATE INDEX idx_pinoria_onboarding_sessions_center
  ON pinoria_onboarding_sessions(center_id,status,opened_at);
CREATE UNIQUE INDEX idx_pinoria_onboarding_one_open_session
  ON pinoria_onboarding_sessions(grant_id) WHERE status='OPEN';
CREATE UNIQUE INDEX idx_pinoria_onboarding_one_committed_session
  ON pinoria_onboarding_sessions(grant_id) WHERE status='COMMITTED';

-- Onboarding presentation joins the existing FIFO. Student/visit are optional only
-- for this Self-native ceremony; existing presentation kinds retain legacy shape.
DROP TRIGGER IF EXISTS pinoria_wish_mirror_tv_presentation;
DROP TRIGGER IF EXISTS pinoria_tv_presentation_update_guard;
DROP TRIGGER IF EXISTS pinoria_tv_presentation_delete_guard;
CREATE TABLE pinoria_tv_presentation_events_v0100 (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  student_profile_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
  visit_id TEXT REFERENCES student_visits(id) ON DELETE RESTRICT,
  pinoria_self_id TEXT REFERENCES pinoria_selfs(id) ON DELETE RESTRICT,
  event_kind TEXT NOT NULL CHECK(event_kind IN ('WISH_REVEAL','EGG_HATCH','COMPANION_RITUAL','ONBOARDING_CEREMONY')),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  completed_at TEXT,
  CHECK(
    (event_kind='ONBOARDING_CEREMONY' AND pinoria_self_id IS NOT NULL)
    OR (event_kind<>'ONBOARDING_CEREMONY' AND student_profile_id IS NOT NULL AND visit_id IS NOT NULL)
  )
);
INSERT INTO pinoria_tv_presentation_events_v0100(sequence,id,center_id,student_profile_id,visit_id,pinoria_self_id,event_kind,payload_json,created_at,claimed_at,completed_at)
SELECT sequence,id,center_id,student_profile_id,visit_id,NULL,event_kind,payload_json,created_at,claimed_at,completed_at
FROM pinoria_tv_presentation_events;
-- Preserve dependent materialization receipts before rebuilding the referenced TV event parent.
CREATE TEMP TABLE pap722_saved_materialization_events AS SELECT * FROM pinoria_companion_materialization_events;
DROP TABLE pinoria_companion_materialization_events;
DROP TABLE pinoria_tv_presentation_events;
ALTER TABLE pinoria_tv_presentation_events_v0100 RENAME TO pinoria_tv_presentation_events;
CREATE TABLE pinoria_companion_materialization_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  companion_id TEXT NOT NULL REFERENCES pinoria_companions(id) ON DELETE RESTRICT,
  visit_id TEXT NOT NULL REFERENCES student_visits(id) ON DELETE RESTRICT,
  from_level INTEGER NOT NULL CHECK(from_level>=1),
  to_level INTEGER NOT NULL CHECK(to_level=from_level+1),
  readiness_rule_key TEXT NOT NULL CHECK(length(trim(readiness_rule_key)) BETWEEN 1 AND 160),
  readiness_rule_snapshot_json TEXT CHECK(readiness_rule_snapshot_json IS NULL OR json_valid(readiness_rule_snapshot_json)),
  presentation_id TEXT NOT NULL UNIQUE REFERENCES pinoria_tv_presentation_events(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(companion_id,from_level,to_level)
);
INSERT INTO pinoria_companion_materialization_events(id,companion_id,visit_id,from_level,to_level,readiness_rule_key,readiness_rule_snapshot_json,presentation_id,created_at)
SELECT id,companion_id,visit_id,from_level,to_level,readiness_rule_key,readiness_rule_snapshot_json,presentation_id,created_at FROM pap722_saved_materialization_events;
DROP TABLE pap722_saved_materialization_events;
CREATE INDEX idx_pinoria_companion_materialization_history ON pinoria_companion_materialization_events(companion_id,created_at,id);
CREATE TRIGGER pinoria_companion_materialization_update_guard BEFORE UPDATE ON pinoria_companion_materialization_events BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_MATERIALIZATION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_companion_materialization_delete_guard BEFORE DELETE ON pinoria_companion_materialization_events BEGIN SELECT RAISE(ABORT,'PINORIA_COMPANION_MATERIALIZATION_IMMUTABLE'); END;
CREATE INDEX idx_pinoria_tv_presentation_queue ON pinoria_tv_presentation_events(center_id,claimed_at,completed_at,sequence);
CREATE UNIQUE INDEX idx_pinoria_tv_one_active_center ON pinoria_tv_presentation_events(center_id) WHERE claimed_at IS NOT NULL AND completed_at IS NULL;
CREATE TRIGGER pinoria_wish_mirror_tv_presentation
AFTER INSERT ON pinoria_wish_outbox_events
WHEN NEW.event_type='WISH_REVEAL_READY' AND NEW.center_id IS NOT NULL AND NEW.student_profile_id IS NOT NULL AND NEW.visit_id IS NOT NULL
BEGIN
  INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,event_kind,payload_json,created_at)
  VALUES(NEW.id,NEW.center_id,NEW.student_profile_id,NEW.visit_id,'WISH_REVEAL',json_object('kind','WISH_REVEAL','projection',json(NEW.payload_json)),NEW.created_at);
END;
CREATE TRIGGER pinoria_tv_presentation_update_guard
BEFORE UPDATE ON pinoria_tv_presentation_events
WHEN NOT (
  NEW.sequence=OLD.sequence AND NEW.id=OLD.id AND NEW.center_id=OLD.center_id
  AND COALESCE(NEW.student_profile_id,'')=COALESCE(OLD.student_profile_id,'')
  AND COALESCE(NEW.visit_id,'')=COALESCE(OLD.visit_id,'')
  AND COALESCE(NEW.pinoria_self_id,'')=COALESCE(OLD.pinoria_self_id,'')
  AND NEW.event_kind=OLD.event_kind AND NEW.payload_json=OLD.payload_json AND NEW.created_at=OLD.created_at
  AND (
    (OLD.claimed_at IS NULL AND NEW.claimed_at IS NOT NULL AND OLD.completed_at IS NULL AND NEW.completed_at IS NULL)
    OR (OLD.claimed_at IS NOT NULL AND NEW.claimed_at=OLD.claimed_at AND OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL)
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_PRESENTATION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_tv_presentation_delete_guard BEFORE DELETE ON pinoria_tv_presentation_events
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_PRESENTATION_IMMUTABLE'); END;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
