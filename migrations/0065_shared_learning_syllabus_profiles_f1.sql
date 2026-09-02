-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

-- Fail before any F1 schema mutation if either mapped Path already owns F0 Syllabus history.
-- Selecting an existing conflicting row back into the same primary key is a zero-write assertion:
-- no conflict selects zero rows; a conflict aborts on learning_syllabi.id uniqueness.
INSERT INTO learning_syllabi(
  id,owner_type,owner_id,code,lifecycle,revision,created_by_user_id,created_at,
  archived_by_user_id,archived_at,archive_reason
)
SELECT id,owner_type,owner_id,code,lifecycle,revision,created_by_user_id,created_at,
  archived_by_user_id,archived_at,archive_reason
FROM learning_syllabi
WHERE owner_type='HOUSE_PATH' AND owner_id IN (
  '01a03c6e-cc58-7d81-ac8e-aa15cdc52a9c',
  '01a03c6e-cc58-7175-bec5-b518313a1584'
)
LIMIT 1;

CREATE TABLE learning_curriculum_owners (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  code TEXT NOT NULL UNIQUE CHECK(length(code) BETWEEN 1 AND 64 AND code=lower(trim(code)) AND code NOT GLOB '*[^a-z0-9_-]*'),
  lifecycle TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(lifecycle IN ('ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE learning_curriculum_path_mappings (
  path_program_id TEXT PRIMARY KEY NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  curriculum_owner_id TEXT NOT NULL REFERENCES learning_curriculum_owners(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(path_program_id,curriculum_owner_id)
);
CREATE INDEX idx_learning_curriculum_path_mapping_owner
  ON learning_curriculum_path_mappings(curriculum_owner_id,path_program_id);

INSERT INTO learning_curriculum_owners(id,code,lifecycle,created_at,updated_at)
VALUES('01a03c6e-cc60-7a11-8000-000000000001','little-piner','ACTIVE','2026-09-02T00:00:00.000Z','2026-09-02T00:00:00.000Z');

INSERT INTO learning_curriculum_path_mappings(path_program_id,curriculum_owner_id,created_at) VALUES
  ('01a03c6e-cc58-7d81-ac8e-aa15cdc52a9c','01a03c6e-cc60-7a11-8000-000000000001','2026-09-02T00:00:00.000Z'),
  ('01a03c6e-cc58-7175-bec5-b518313a1584','01a03c6e-cc60-7a11-8000-000000000001','2026-09-02T00:00:00.000Z');

DROP TRIGGER learning_syllabus_house_owner_insert_guard;
DROP TRIGGER learning_syllabus_identity_immutable;
DROP TRIGGER learning_syllabus_archived_immutable;
DROP TRIGGER learning_syllabus_archive_transition;
DROP TRIGGER learning_syllabus_delete_guard;

CREATE TABLE learning_syllabi_f1 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  owner_type TEXT NOT NULL CHECK(owner_type IN ('HOUSE_PATH','TOPPI_PROGRAM','HOUSE_CURRICULUM')),
  owner_id TEXT NOT NULL CHECK(length(owner_id)=36 AND lower(owner_id)=owner_id AND substr(owner_id,15,1)='7'),
  code TEXT NOT NULL CHECK(length(code) BETWEEN 1 AND 64 AND code=lower(trim(code)) AND code NOT GLOB '*[^a-z0-9_-]*'),
  lifecycle TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(lifecycle IN ('ACTIVE','ARCHIVED')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  archived_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  archived_at TEXT,
  archive_reason TEXT CHECK(archive_reason IS NULL OR length(trim(archive_reason)) BETWEEN 1 AND 500),
  UNIQUE(owner_type,owner_id,code),
  CHECK((lifecycle='ACTIVE' AND archived_by_user_id IS NULL AND archived_at IS NULL AND archive_reason IS NULL)
    OR (lifecycle='ARCHIVED' AND archived_by_user_id IS NOT NULL AND archived_at IS NOT NULL AND archive_reason IS NOT NULL))
);
INSERT INTO learning_syllabi_f1 SELECT * FROM learning_syllabi;
DROP TABLE learning_syllabi;
ALTER TABLE learning_syllabi_f1 RENAME TO learning_syllabi;
CREATE INDEX idx_learning_syllabi_owner ON learning_syllabi(owner_type,owner_id,lifecycle,code,id);

CREATE TRIGGER learning_syllabus_house_owner_insert_guard BEFORE INSERT ON learning_syllabi
WHEN NEW.owner_type='HOUSE_PATH' AND NOT EXISTS(SELECT 1 FROM path_programs WHERE id=NEW.owner_id AND status='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SYLLABUS_OWNER_INVALID'); END;
CREATE TRIGGER learning_syllabus_curriculum_owner_insert_guard BEFORE INSERT ON learning_syllabi
WHEN NEW.owner_type='HOUSE_CURRICULUM' AND NOT EXISTS(SELECT 1 FROM learning_curriculum_owners WHERE id=NEW.owner_id AND lifecycle='ACTIVE')
BEGIN SELECT RAISE(ABORT,'SYLLABUS_OWNER_INVALID'); END;
CREATE TRIGGER learning_syllabus_mapped_path_owner_insert_guard BEFORE INSERT ON learning_syllabi
WHEN NEW.owner_type='HOUSE_PATH' AND EXISTS(SELECT 1 FROM learning_curriculum_path_mappings WHERE path_program_id=NEW.owner_id)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_OWNER_INVALID'); END;
CREATE TRIGGER learning_syllabus_profile_path_code_stable BEFORE UPDATE OF code ON path_programs
WHEN OLD.code<>NEW.code
  AND (OLD.code IN ('artchitect','pianohouse') OR NEW.code IN ('artchitect','pianohouse'))
  AND EXISTS(SELECT 1 FROM learning_syllabi s WHERE s.owner_type='HOUSE_PATH' AND s.owner_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_APPLICABILITY_IMMUTABLE'); END;
CREATE TRIGGER learning_syllabus_identity_immutable BEFORE UPDATE OF owner_type,owner_id,code,created_by_user_id,created_at ON learning_syllabi
BEGIN SELECT RAISE(ABORT,'SYLLABUS_CROSS_OWNER_DENIED'); END;
CREATE TRIGGER learning_syllabus_archived_immutable BEFORE UPDATE ON learning_syllabi WHEN OLD.lifecycle='ARCHIVED'
BEGIN SELECT RAISE(ABORT,'SYLLABUS_ARCHIVED'); END;
CREATE TRIGGER learning_syllabus_archive_transition BEFORE UPDATE OF lifecycle ON learning_syllabi
WHEN NOT(OLD.lifecycle='ACTIVE' AND NEW.lifecycle='ARCHIVED')
BEGIN SELECT RAISE(ABORT,'SYLLABUS_ARCHIVED'); END;
CREATE TRIGGER learning_syllabus_delete_guard BEFORE DELETE ON learning_syllabi
BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER learning_curriculum_owner_update_guard BEFORE UPDATE OF id,code,created_at ON learning_curriculum_owners
BEGIN SELECT RAISE(ABORT,'SYLLABUS_OWNER_INVALID'); END;
CREATE TRIGGER learning_curriculum_owner_delete_guard BEFORE DELETE ON learning_curriculum_owners
BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER learning_curriculum_path_mapping_update_guard BEFORE UPDATE ON learning_curriculum_path_mappings
BEGIN SELECT RAISE(ABORT,'SYLLABUS_OWNER_INVALID'); END;
CREATE TRIGGER learning_curriculum_path_mapping_delete_guard BEFORE DELETE ON learning_curriculum_path_mappings
BEGIN SELECT RAISE(ABORT,'SYLLABUS_OWNER_INVALID'); END;

CREATE TABLE learning_syllabus_profile_attachments (
  syllabus_version_id TEXT PRIMARY KEY NOT NULL REFERENCES learning_syllabus_versions(id) ON DELETE RESTRICT,
  profile_kind TEXT NOT NULL CHECK(profile_kind IN ('ARTCHITECT','PIANOHOUSE','LITTLE_PINER')),
  state TEXT NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','FROZEN')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  frozen_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  frozen_at TEXT,
  CHECK((state='DRAFT' AND frozen_by_user_id IS NULL AND frozen_at IS NULL)
    OR (state='FROZEN' AND frozen_by_user_id IS NOT NULL AND frozen_at IS NOT NULL))
);
CREATE INDEX idx_learning_syllabus_profile_kind_state
  ON learning_syllabus_profile_attachments(profile_kind,state,syllabus_version_id);

CREATE TRIGGER learning_syllabus_profile_insert_guard BEFORE INSERT ON learning_syllabus_profile_attachments
WHEN NOT EXISTS(
  SELECT 1 FROM learning_syllabus_versions v
  JOIN learning_syllabi s ON s.id=v.syllabus_id AND s.lifecycle='ACTIVE'
  LEFT JOIN path_programs p ON s.owner_type='HOUSE_PATH' AND p.id=s.owner_id
  LEFT JOIN learning_curriculum_owners c ON s.owner_type='HOUSE_CURRICULUM' AND c.id=s.owner_id
  WHERE v.id=NEW.syllabus_version_id AND v.state='DRAFT' AND (
    (s.owner_type='HOUSE_PATH' AND p.code='artchitect' AND NEW.profile_kind='ARTCHITECT')
    OR (s.owner_type='HOUSE_PATH' AND p.code='pianohouse' AND NEW.profile_kind='PIANOHOUSE')
    OR (s.owner_type='HOUSE_CURRICULUM' AND c.code='little-piner' AND c.lifecycle='ACTIVE' AND NEW.profile_kind='LITTLE_PINER')
  )
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_KIND_MISMATCH'); END;

CREATE TRIGGER learning_syllabus_profile_update_guard BEFORE UPDATE ON learning_syllabus_profile_attachments
WHEN NOT(
  OLD.state='DRAFT' AND NEW.state='FROZEN'
  AND NEW.syllabus_version_id=OLD.syllabus_version_id
  AND NEW.profile_kind=OLD.profile_kind
  AND NEW.revision=OLD.revision+1
  AND NEW.created_by_user_id=OLD.created_by_user_id AND NEW.created_at=OLD.created_at
  AND NEW.frozen_by_user_id IS NOT NULL AND NEW.frozen_at IS NOT NULL
  AND EXISTS(SELECT 1 FROM learning_syllabus_versions v WHERE v.id=OLD.syllabus_version_id AND v.state='DRAFT')
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_PUBLISHED_IMMUTABLE'); END;

CREATE TRIGGER learning_syllabus_profile_delete_guard BEFORE DELETE ON learning_syllabus_profile_attachments
BEGIN SELECT RAISE(ABORT,'SYLLABUS_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER learning_syllabus_mapped_path_publish_guard BEFORE UPDATE OF state ON learning_syllabus_versions
WHEN OLD.state='DRAFT' AND NEW.state='PUBLISHED' AND EXISTS(
  SELECT 1 FROM learning_syllabi s
  JOIN learning_curriculum_path_mappings m ON s.owner_type='HOUSE_PATH' AND m.path_program_id=s.owner_id
  WHERE s.id=OLD.syllabus_id
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_OWNER_INVALID'); END;

CREATE TRIGGER learning_syllabus_required_profile_publish_guard BEFORE UPDATE OF state ON learning_syllabus_versions
WHEN OLD.state='DRAFT' AND NEW.state='PUBLISHED' AND EXISTS(
  SELECT 1 FROM learning_syllabi s
  LEFT JOIN path_programs p ON s.owner_type='HOUSE_PATH' AND p.id=s.owner_id
  LEFT JOIN learning_curriculum_owners c ON s.owner_type='HOUSE_CURRICULUM' AND c.id=s.owner_id
  WHERE s.id=OLD.syllabus_id AND (
    (s.owner_type='HOUSE_PATH' AND p.code='artchitect')
    OR (s.owner_type='HOUSE_PATH' AND p.code='pianohouse')
    OR (s.owner_type='HOUSE_CURRICULUM' AND c.code='little-piner' AND c.lifecycle='ACTIVE')
  ) AND NOT EXISTS(
    SELECT 1 FROM learning_syllabus_profile_attachments a
    WHERE a.syllabus_version_id=OLD.id AND a.state='FROZEN' AND a.profile_kind=CASE
      WHEN s.owner_type='HOUSE_PATH' AND p.code='artchitect' THEN 'ARTCHITECT'
      WHEN s.owner_type='HOUSE_PATH' AND p.code='pianohouse' THEN 'PIANOHOUSE'
      WHEN s.owner_type='HOUSE_CURRICULUM' AND c.code='little-piner' THEN 'LITTLE_PINER'
    END
  )
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_PROFILE_REQUIRED'); END;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
