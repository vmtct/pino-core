-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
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
  head_variant_id TEXT REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  body_variant_id TEXT REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  back_variant_id TEXT REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  last_command_key_hash TEXT NOT NULL CHECK(length(last_command_key_hash)=64 AND last_command_key_hash=lower(last_command_key_hash)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TRIGGER pinoria_character_loadout_character_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_characters c
  WHERE c.id=NEW.character_id AND c.student_profile_id=NEW.student_profile_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CHARACTER_MISMATCH'); END;

CREATE TRIGGER pinoria_character_loadout_insert_learner_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NOT EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LEARNER_UNAVAILABLE'); END;

CREATE TRIGGER pinoria_character_loadout_insert_catalog_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN (NEW.head_variant_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.head_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'))
  OR (NEW.body_variant_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.body_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'))
  OR (NEW.back_variant_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.back_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_UNAVAILABLE'); END;

CREATE TRIGGER pinoria_character_loadout_head_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NEW.head_variant_id IS NOT NULL AND NOT (
  EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.head_variant_id AND w.slot='HEADWEAR')
  OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g JOIN pinoria_wearable_variants v ON v.id=g.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.head_variant_id AND w.slot='HEADWEAR')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_HEAD_INVALID'); END;

CREATE TRIGGER pinoria_character_loadout_body_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NEW.body_variant_id IS NOT NULL AND NOT (
  EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.body_variant_id AND w.slot='OUTFIT')
  OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g JOIN pinoria_wearable_variants v ON v.id=g.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.body_variant_id AND w.slot='OUTFIT')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_BODY_INVALID'); END;
CREATE TRIGGER pinoria_character_loadout_back_guard
BEFORE INSERT ON pinoria_character_loadouts
WHEN NEW.back_variant_id IS NOT NULL AND NOT (
  EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.back_variant_id AND w.slot='WINGS')
  OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g JOIN pinoria_wearable_variants v ON v.id=g.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.back_variant_id AND w.slot='WINGS')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_BACK_INVALID'); END;

CREATE TRIGGER pinoria_character_loadout_update_identity_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NEW.character_id<>OLD.character_id
  OR NEW.student_profile_id<>OLD.student_profile_id
  OR NEW.created_at<>OLD.created_at
  OR NEW.version<>OLD.version+1
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_IMMUTABLE_IDENTITY'); END;

CREATE TRIGGER pinoria_character_loadout_update_learner_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NOT EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LEARNER_UNAVAILABLE'); END;

CREATE TRIGGER pinoria_character_loadout_update_catalog_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN (NEW.head_variant_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.head_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'))
  OR (NEW.body_variant_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.body_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'))
  OR (NEW.back_variant_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=NEW.back_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE'))
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_UNAVAILABLE'); END;

CREATE TRIGGER pinoria_character_loadout_update_head_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NEW.head_variant_id IS NOT NULL AND NOT (
  EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.head_variant_id AND w.slot='HEADWEAR')
  OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g JOIN pinoria_wearable_variants v ON v.id=g.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.head_variant_id AND w.slot='HEADWEAR')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_HEAD_INVALID'); END;
CREATE TRIGGER pinoria_character_loadout_update_body_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NEW.body_variant_id IS NOT NULL AND NOT (
  EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.body_variant_id AND w.slot='OUTFIT')
  OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g JOIN pinoria_wearable_variants v ON v.id=g.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.body_variant_id AND w.slot='OUTFIT')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_BODY_INVALID'); END;

CREATE TRIGGER pinoria_character_loadout_update_back_guard
BEFORE UPDATE ON pinoria_character_loadouts
WHEN NEW.back_variant_id IS NOT NULL AND NOT (
  EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=NEW.back_variant_id AND w.slot='WINGS')
  OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g JOIN pinoria_wearable_variants v ON v.id=g.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=NEW.back_variant_id AND w.slot='WINGS')
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_BACK_INVALID'); END;

CREATE TRIGGER pinoria_character_loadout_delete_guard
BEFORE DELETE ON pinoria_character_loadouts
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_LOADOUT_IMMUTABLE'); END;

CREATE TRIGGER pinoria_equipped_wearable_catalog_guard
BEFORE UPDATE OF slot,status ON pinoria_wearable_items
WHEN (NEW.slot<>OLD.slot OR NEW.status<>'ACTIVE') AND EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v
  JOIN pinoria_character_loadouts l
    ON l.head_variant_id=v.id OR l.body_variant_id=v.id OR l.back_variant_id=v.id
  WHERE v.wearable_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_IN_USE'); END;

CREATE TRIGGER pinoria_equipped_variant_catalog_guard
BEFORE UPDATE OF wearable_id,status ON pinoria_wearable_variants
WHEN (NEW.wearable_id<>OLD.wearable_id OR NEW.status<>'ACTIVE') AND EXISTS(
  SELECT 1 FROM pinoria_character_loadouts l
  WHERE l.head_variant_id=OLD.id OR l.body_variant_id=OLD.id OR l.back_variant_id=OLD.id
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
