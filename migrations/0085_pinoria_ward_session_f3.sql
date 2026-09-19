-- PNR-WARD/F3-SESSION: deterministic visit-bound three-choice wardrobe selection.
CREATE TABLE pinoria_ward_session_candidate_sets (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL UNIQUE REFERENCES student_visits(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  policy_version TEXT NOT NULL CHECK(length(trim(policy_version)) BETWEEN 1 AND 80),
  loadout_version_before INTEGER NOT NULL CHECK(loadout_version_before>=0),
  wardrobe_version_before INTEGER NOT NULL CHECK(wardrobe_version_before>=0),
  candidate_1_variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  candidate_2_variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  candidate_3_variant_id TEXT NOT NULL REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  selected_variant_id TEXT REFERENCES pinoria_wearable_variants(id) ON DELETE RESTRICT,
  selected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  selected_command_key_hash TEXT,
  selected_at TEXT,
  loadout_version_after INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version IN (1,2)),
  CHECK(candidate_1_variant_id<>candidate_2_variant_id AND candidate_1_variant_id<>candidate_3_variant_id AND candidate_2_variant_id<>candidate_3_variant_id),
  CHECK(selected_variant_id IS NULL OR selected_variant_id IN (candidate_1_variant_id,candidate_2_variant_id,candidate_3_variant_id)),
  CHECK((version=1 AND selected_variant_id IS NULL AND selected_by_user_id IS NULL AND selected_command_key_hash IS NULL AND selected_at IS NULL AND loadout_version_after IS NULL)
     OR (version=2 AND selected_variant_id IS NOT NULL AND selected_by_user_id IS NOT NULL AND selected_command_key_hash IS NOT NULL AND length(selected_command_key_hash)=64 AND selected_at IS NOT NULL AND loadout_version_after=loadout_version_before+1))
);
CREATE INDEX idx_pinoria_ward_session_center_open ON pinoria_ward_session_candidate_sets(center_id,selected_at,created_at,visit_id);
CREATE INDEX idx_pinoria_ward_session_student ON pinoria_ward_session_candidate_sets(student_profile_id,created_at,visit_id);

CREATE TRIGGER pinoria_ward_session_insert_context_guard BEFORE INSERT ON pinoria_ward_session_candidate_sets
WHEN NOT EXISTS(
  SELECT 1 FROM student_visits v
  JOIN student_profiles s ON s.id=v.student_profile_id
  JOIN pinoria_characters c ON c.student_profile_id=v.student_profile_id
  WHERE v.id=NEW.visit_id AND v.student_profile_id=NEW.student_profile_id AND v.center_id=NEW.center_id
    AND v.checked_out_at IS NULL AND s.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SESSION_UNAVAILABLE'); END;

CREATE TRIGGER pinoria_ward_session_insert_snapshot_guard BEFORE INSERT ON pinoria_ward_session_candidate_sets
WHEN COALESCE((SELECT l.version FROM pinoria_character_loadouts l WHERE l.student_profile_id=NEW.student_profile_id),0)<>NEW.loadout_version_before
  OR COALESCE((SELECT w.version FROM pinoria_wardrobe_state w WHERE w.student_profile_id=NEW.student_profile_id),0)<>NEW.wardrobe_version_before
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SESSION_STALE'); END;

CREATE TRIGGER pinoria_ward_session_insert_candidate_guard BEFORE INSERT ON pinoria_ward_session_candidate_sets
WHEN
  NOT EXISTS(
    SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id
    WHERE v.id=NEW.candidate_1_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE' AND w.item_type='WEARABLE' AND w.slot IS NOT NULL
      AND (EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=v.id)
        OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=v.id))
      AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=NEW.student_profile_id AND r.variant_id=v.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN pinoria_character_loadout_slots s ON s.character_id=l.character_id WHERE l.student_profile_id=NEW.student_profile_id AND s.slot=CASE WHEN w.slot='WINGS' THEN 'BACK' ELSE w.slot END AND s.variant_id=v.id)
  )
  OR NOT EXISTS(
    SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id
    WHERE v.id=NEW.candidate_2_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE' AND w.item_type='WEARABLE' AND w.slot IS NOT NULL
      AND (EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=v.id)
        OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=v.id))
      AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=NEW.student_profile_id AND r.variant_id=v.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN pinoria_character_loadout_slots s ON s.character_id=l.character_id WHERE l.student_profile_id=NEW.student_profile_id AND s.slot=CASE WHEN w.slot='WINGS' THEN 'BACK' ELSE w.slot END AND s.variant_id=v.id)
  )
  OR NOT EXISTS(
    SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id
    WHERE v.id=NEW.candidate_3_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE' AND w.item_type='WEARABLE' AND w.slot IS NOT NULL
      AND (EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=NEW.student_profile_id AND o.variant_id=v.id)
        OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=NEW.student_profile_id AND g.variant_id=v.id))
      AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=NEW.student_profile_id AND r.variant_id=v.id)
      AND NOT EXISTS(SELECT 1 FROM pinoria_character_loadouts l JOIN pinoria_character_loadout_slots s ON s.character_id=l.character_id WHERE l.student_profile_id=NEW.student_profile_id AND s.slot=CASE WHEN w.slot='WINGS' THEN 'BACK' ELSE w.slot END AND s.variant_id=v.id)
  )
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SESSION_INVALID_CANDIDATE'); END;

CREATE TRIGGER pinoria_ward_session_update_guard BEFORE UPDATE ON pinoria_ward_session_candidate_sets
WHEN NOT (
  OLD.version=1 AND NEW.version=2
  AND NEW.id=OLD.id AND NEW.visit_id=OLD.visit_id AND NEW.student_profile_id=OLD.student_profile_id AND NEW.center_id=OLD.center_id
  AND NEW.policy_version=OLD.policy_version AND NEW.loadout_version_before=OLD.loadout_version_before AND NEW.wardrobe_version_before=OLD.wardrobe_version_before
  AND NEW.candidate_1_variant_id=OLD.candidate_1_variant_id AND NEW.candidate_2_variant_id=OLD.candidate_2_variant_id AND NEW.candidate_3_variant_id=OLD.candidate_3_variant_id
  AND NEW.created_by_user_id=OLD.created_by_user_id AND NEW.created_at=OLD.created_at
  AND NEW.selected_variant_id IN (OLD.candidate_1_variant_id,OLD.candidate_2_variant_id,OLD.candidate_3_variant_id)
  AND NEW.selected_command_key_hash IS NOT NULL AND length(NEW.selected_command_key_hash)=64
  AND NEW.selected_by_user_id IS NOT NULL AND NEW.selected_at IS NOT NULL AND NEW.loadout_version_after=OLD.loadout_version_before+1
  AND EXISTS(SELECT 1 FROM student_visits v WHERE v.id=OLD.visit_id AND v.student_profile_id=OLD.student_profile_id AND v.center_id=OLD.center_id AND v.checked_out_at IS NULL)
  AND COALESCE((SELECT l.version FROM pinoria_character_loadouts l WHERE l.student_profile_id=OLD.student_profile_id),0)=OLD.loadout_version_before+1
  AND EXISTS(
    SELECT 1 FROM pinoria_character_loadouts l
    JOIN pinoria_wearable_variants v ON v.id=NEW.selected_variant_id
    JOIN pinoria_wearable_items w ON w.id=v.wearable_id
    JOIN command_receipts r ON r.command_scope='pinoria.wardrobe.loadout.apply'
      AND r.idempotency_key_hash=NEW.selected_command_key_hash AND r.subject_id=l.character_id
    WHERE l.student_profile_id=OLD.student_profile_id AND l.version=OLD.loadout_version_before+1
      AND l.last_command_key_hash=NEW.selected_command_key_hash
      AND CAST(json_extract(r.result_json,'$.version') AS INTEGER)=l.version
      AND json_extract(json_extract(r.result_json,'$.slots'),'$."' || (CASE WHEN w.slot='WINGS' THEN 'BACK' ELSE w.slot END) || '"')=NEW.selected_variant_id
  )
  AND EXISTS(
    SELECT 1 FROM pinoria_character_loadouts l
    JOIN pinoria_character_loadout_slots s ON s.character_id=l.character_id
    JOIN pinoria_wearable_variants v ON v.id=NEW.selected_variant_id
    JOIN pinoria_wearable_items w ON w.id=v.wearable_id
    WHERE l.student_profile_id=OLD.student_profile_id AND l.version=OLD.loadout_version_before+1
      AND s.slot=CASE WHEN w.slot='WINGS' THEN 'BACK' ELSE w.slot END AND s.variant_id=NEW.selected_variant_id AND s.loadout_version=l.version
  )
  AND EXISTS(
    SELECT 1 FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id
    WHERE v.id=NEW.selected_variant_id AND v.status='ACTIVE' AND w.status='ACTIVE' AND w.item_type='WEARABLE' AND w.slot IS NOT NULL
      AND (EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=OLD.student_profile_id AND o.variant_id=v.id)
        OR EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=OLD.student_profile_id AND g.variant_id=v.id))
      AND NOT EXISTS(SELECT 1 FROM pinoria_wearable_variant_revocations r WHERE r.student_profile_id=OLD.student_profile_id AND r.variant_id=v.id)
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SESSION_CONFLICT'); END;

CREATE TRIGGER pinoria_ward_session_delete_guard BEFORE DELETE ON pinoria_ward_session_candidate_sets
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_SESSION_IMMUTABLE'); END;
