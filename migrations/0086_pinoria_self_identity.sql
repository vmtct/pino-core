-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE persons (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE TRIGGER person_delete_guard BEFORE DELETE ON persons BEGIN SELECT RAISE(ABORT,'CANONICAL_IDENTITY_DELETE_FORBIDDEN'); END;

CREATE TABLE person_student_profile_links (
  student_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  person_id TEXT NOT NULL UNIQUE REFERENCES persons(id) ON DELETE RESTRICT,
  link_source TEXT NOT NULL CHECK(link_source IN ('MIGRATION_STUDENT_COMPAT','STUDENT_PINORIA_PROVISIONING')),
  created_at TEXT NOT NULL
);
CREATE TRIGGER person_student_profile_link_update_guard BEFORE UPDATE ON person_student_profile_links BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_IMMUTABLE'); END;
CREATE TRIGGER person_student_profile_link_delete_guard BEFORE DELETE ON person_student_profile_links BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_IMMUTABLE'); END;

CREATE TABLE person_staff_member_links (
  staff_member_id TEXT PRIMARY KEY NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  person_id TEXT NOT NULL UNIQUE REFERENCES persons(id) ON DELETE RESTRICT,
  link_source TEXT NOT NULL CHECK(link_source IN ('STAFF_PINORIA_PROVISIONING','EXPLICIT_PERSON_RECONCILIATION')),
  created_at TEXT NOT NULL
);
CREATE TRIGGER person_staff_member_link_update_guard BEFORE UPDATE ON person_staff_member_links BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_IMMUTABLE'); END;
CREATE TRIGGER person_staff_member_link_delete_guard BEFORE DELETE ON person_staff_member_links BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_IMMUTABLE'); END;

CREATE TABLE pinoria_selfs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  person_id TEXT NOT NULL UNIQUE REFERENCES persons(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE TRIGGER pinoria_self_delete_guard BEFORE DELETE ON pinoria_selfs BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_IMMUTABLE'); END;
CREATE TRIGGER pinoria_self_person_guard BEFORE UPDATE OF person_id ON pinoria_selfs WHEN NEW.person_id<>OLD.person_id BEGIN SELECT RAISE(ABORT,'PINORIA_SELF_PERSON_IMMUTABLE'); END;

-- Existing PINO House learners are explicit compatibility relations. Derive stable
-- UUIDv7-shaped Person/Self ids bijectively from each StudentProfile id so migration
-- retries/upgrades never rely on names, email, phone, or other mutable identity labels.
CREATE TABLE person_identity_backfill_v0086 (
  student_profile_id TEXT PRIMARY KEY NOT NULL,
  person_id TEXT NOT NULL UNIQUE,
  pinoria_self_id TEXT NOT NULL UNIQUE
);

INSERT INTO person_identity_backfill_v0086(student_profile_id,person_id,pinoria_self_id)
SELECT id,
  substr(id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(id,36,1)) % 16)+1,1),
  substr(id,1,35) || substr('0123456789abcdef',((instr('0123456789abcdef',substr(id,36,1))+1) % 16)+1,1)
FROM student_profiles;

INSERT INTO persons(id,created_at,updated_at,version)
SELECT b.person_id,s.created_at,s.updated_at,1
FROM person_identity_backfill_v0086 b
JOIN student_profiles s ON s.id=b.student_profile_id;

INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at)
SELECT b.student_profile_id,b.person_id,'MIGRATION_STUDENT_COMPAT',s.updated_at
FROM person_identity_backfill_v0086 b
JOIN student_profiles s ON s.id=b.student_profile_id;

INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version)
SELECT b.pinoria_self_id,b.person_id,'ACTIVE',s.created_at,s.updated_at,1
FROM person_identity_backfill_v0086 b
JOIN student_profiles s ON s.id=b.student_profile_id;

ALTER TABLE pinoria_characters ADD COLUMN pinoria_self_id TEXT REFERENCES pinoria_selfs(id) ON DELETE RESTRICT;

UPDATE pinoria_characters
SET pinoria_self_id=(
  SELECT b.pinoria_self_id FROM person_identity_backfill_v0086 b
  WHERE b.student_profile_id=pinoria_characters.student_profile_id
);

CREATE UNIQUE INDEX idx_pinoria_characters_self
  ON pinoria_characters(pinoria_self_id)
  WHERE pinoria_self_id IS NOT NULL;

CREATE TRIGGER pinoria_character_self_insert_guard
BEFORE INSERT ON pinoria_characters
WHEN NEW.pinoria_self_id IS NOT NULL AND NOT EXISTS (
  SELECT 1
  FROM pinoria_selfs ps
  JOIN person_student_profile_links l ON l.person_id=ps.person_id
  WHERE ps.id=NEW.pinoria_self_id AND l.student_profile_id=NEW.student_profile_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_CHARACTER_SELF_IDENTITY_MISMATCH'); END;

CREATE TRIGGER pinoria_character_self_update_guard
BEFORE UPDATE OF pinoria_self_id,student_profile_id ON pinoria_characters
WHEN NEW.pinoria_self_id IS NOT NULL AND NOT EXISTS (
  SELECT 1
  FROM pinoria_selfs ps
  JOIN person_student_profile_links l ON l.person_id=ps.person_id
  WHERE ps.id=NEW.pinoria_self_id AND l.student_profile_id=NEW.student_profile_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_CHARACTER_SELF_IDENTITY_MISMATCH'); END;

DROP TABLE person_identity_backfill_v0086;

-- Temporary cutover guard: 0086 and 0087 are separate D1 migration transactions.
-- Keep legacy-created learners identity-complete until 0087 installs the House bridge.
CREATE TRIGGER person_student_identity_cutover_insert_v0086
AFTER INSERT ON student_profiles
WHEN NOT EXISTS (SELECT 1 FROM person_student_profile_links WHERE student_profile_id=NEW.id)
BEGIN
  INSERT INTO persons(id,created_at,updated_at,version)
  VALUES(
    substr(NEW.id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(NEW.id,36,1)) % 16)+1,1),
    NEW.created_at,NEW.updated_at,1
  );
  INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at)
  VALUES(
    NEW.id,
    substr(NEW.id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(NEW.id,36,1)) % 16)+1,1),
    'MIGRATION_STUDENT_COMPAT',
    NEW.updated_at
  );
  INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version)
  VALUES(
    substr(NEW.id,1,35) || substr('0123456789abcdef',((instr('0123456789abcdef',substr(NEW.id,36,1))+1) % 16)+1,1),
    substr(NEW.id,1,35) || substr('0123456789abcdef',(instr('0123456789abcdef',substr(NEW.id,36,1)) % 16)+1,1),
    'ACTIVE',NEW.created_at,NEW.updated_at,1
  );
END;
