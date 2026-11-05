-- PAP-1521 / PAP-1493; Epic PAP-1491 (SPEC-UNLOCK).
-- MIG-0170 RESERVED; predecessor 0169_pinoria_self_active_set_overlay.sql
-- remains an independent open Draft PR at authoring time. DO NOT deploy or
-- merge until exact predecessor SQL SHA, epoch/manifest and populated Staging
-- clone rehearsal are verified under PAP-1387. No V1 commercial Specialty writes.
-- LF line endings are required for D1 migration portability.
PRAGMA foreign_keys = ON;

CREATE TABLE learning_specialties_v2 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
  description TEXT CHECK(description IS NULL OR length(description)<=4000),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags_json) AND json_type(tags_json)='array'),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT
);
CREATE INDEX idx_learning_specialties_v2_path_status
  ON learning_specialties_v2(path_program_id,status,name,id);
CREATE TRIGGER learning_specialties_v2_path_insert BEFORE INSERT ON learning_specialties_v2
WHEN NOT EXISTS(SELECT 1 FROM path_programs p
  WHERE p.id=NEW.path_program_id AND p.status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_PATH_NOT_ACTIVE'); END;
CREATE TRIGGER learning_specialties_v2_path_immutable BEFORE UPDATE OF path_program_id ON learning_specialties_v2
WHEN OLD.path_program_id<>NEW.path_program_id
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_PATH_IMMUTABLE'); END;
CREATE TRIGGER learning_specialties_v2_no_delete BEFORE DELETE ON learning_specialties_v2
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_DELETE_NOT_ALLOWED'); END;

CREATE TABLE learning_specialty_v2_levels (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  specialty_id TEXT NOT NULL REFERENCES learning_specialties_v2(id) ON DELETE RESTRICT,
  sort_order INTEGER NOT NULL CHECK(sort_order>=1),
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(specialty_id,sort_order),
  UNIQUE(specialty_id,id)
);
CREATE INDEX idx_learning_specialty_v2_levels_order
  ON learning_specialty_v2_levels(specialty_id,sort_order,id);

CREATE TABLE learning_specialty_v2_mission_links (
  specialty_id TEXT NOT NULL REFERENCES learning_specialties_v2(id) ON DELETE RESTRICT,
  level_id TEXT NOT NULL,
  mission_id TEXT NOT NULL REFERENCES learning_missions(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  PRIMARY KEY(specialty_id,mission_id),
  FOREIGN KEY(specialty_id,level_id)
    REFERENCES learning_specialty_v2_levels(specialty_id,id) ON DELETE RESTRICT
);
CREATE INDEX idx_learning_specialty_v2_missions_level
  ON learning_specialty_v2_mission_links(level_id,mission_id);
CREATE INDEX idx_learning_specialty_v2_missions_mission
  ON learning_specialty_v2_mission_links(mission_id,specialty_id);
CREATE TRIGGER learning_specialty_v2_mission_path_insert BEFORE INSERT ON learning_specialty_v2_mission_links
WHEN NOT EXISTS (
  SELECT 1 FROM learning_specialties_v2 s
  JOIN learning_missions m ON m.id=NEW.mission_id
  WHERE s.id=NEW.specialty_id AND m.path_program_id=s.path_program_id
    AND m.status='ACTIVE' AND m.reconciliation_status='READY'
)
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_MISSION_PATH_OR_STATE'); END;
CREATE TRIGGER learning_specialty_v2_mission_published_insert BEFORE INSERT ON learning_specialty_v2_mission_links
WHEN (SELECT status FROM learning_specialties_v2 WHERE id=NEW.specialty_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_PUBLISHED_MEMBERSHIP_POLICY_PENDING'); END;
CREATE TRIGGER learning_specialty_v2_mission_published_delete BEFORE DELETE ON learning_specialty_v2_mission_links
WHEN (SELECT status FROM learning_specialties_v2 WHERE id=OLD.specialty_id)<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_PUBLISHED_MEMBERSHIP_POLICY_PENDING'); END;
CREATE TRIGGER learning_specialty_v2_mission_link_immutable BEFORE UPDATE ON learning_specialty_v2_mission_links
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_MISSION_LINK_IMMUTABLE'); END;

CREATE TABLE learning_specialty_v2_prerequisites (
  specialty_id TEXT NOT NULL REFERENCES learning_specialties_v2(id) ON DELETE RESTRICT,
  prerequisite_specialty_id TEXT NOT NULL REFERENCES learning_specialties_v2(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  PRIMARY KEY(specialty_id,prerequisite_specialty_id),
  CHECK(specialty_id<>prerequisite_specialty_id)
);
CREATE INDEX idx_learning_specialty_v2_prerequisite_reverse
  ON learning_specialty_v2_prerequisites(prerequisite_specialty_id,specialty_id);
CREATE TRIGGER learning_specialty_v2_prerequisite_guard BEFORE INSERT ON learning_specialty_v2_prerequisites
BEGIN
  SELECT RAISE(ABORT,'SPECIALTY_V2_PREREQUISITE_PATH_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM learning_specialties_v2 s
    JOIN learning_specialties_v2 p
      ON p.id=NEW.prerequisite_specialty_id AND p.path_program_id=s.path_program_id
    WHERE s.id=NEW.specialty_id
  );
  SELECT RAISE(ABORT,'SPECIALTY_V2_PREREQUISITE_CYCLE')
  WHERE EXISTS (
    WITH RECURSIVE chain(id) AS (
      SELECT NEW.prerequisite_specialty_id
      UNION
      SELECT link.prerequisite_specialty_id
        FROM learning_specialty_v2_prerequisites link
        JOIN chain ON link.specialty_id=chain.id
    )
    SELECT 1 FROM chain WHERE id=NEW.specialty_id
  );
END;
CREATE TRIGGER learning_specialty_v2_prerequisite_immutable BEFORE UPDATE ON learning_specialty_v2_prerequisites
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_PREREQUISITE_IMMUTABLE'); END;

-- Append-only business audit; Catalog service must write this alongside
-- its canonical row mutations atomically with command replay evidence.
CREATE TABLE learning_specialty_v2_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  specialty_id TEXT NOT NULL REFERENCES learning_specialties_v2(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(length(trim(action)) BETWEEN 1 AND 80),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  resulting_version INTEGER NOT NULL CHECK(resulting_version>=1),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  occurred_at TEXT NOT NULL,
  UNIQUE(specialty_id,resulting_version)
);
CREATE INDEX idx_learning_specialty_v2_event_history
  ON learning_specialty_v2_events(specialty_id,occurred_at,id);
CREATE TRIGGER learning_specialty_v2_event_no_update BEFORE UPDATE ON learning_specialty_v2_events
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_AUDIT_IMMUTABLE'); END;
CREATE TRIGGER learning_specialty_v2_event_no_delete BEFORE DELETE ON learning_specialty_v2_events
BEGIN SELECT RAISE(ABORT,'SPECIALTY_V2_AUDIT_IMMUTABLE'); END;
