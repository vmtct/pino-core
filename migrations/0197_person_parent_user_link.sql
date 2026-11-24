-- PAP-2210: immutable Parent↔Person relation and explicit legacy Student↔Person reconciliation.
-- Do not rebuild/drop the existing Student relationship table: legacy presence triggers reference it.
-- New actors only. No inferred name/contact matching or backfill.
PRAGMA foreign_keys = ON;

CREATE TABLE person_student_profile_explicit_links (
  student_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  person_id TEXT NOT NULL UNIQUE REFERENCES persons(id) ON DELETE RESTRICT,
  link_source TEXT NOT NULL CHECK(link_source='EXPLICIT_PERSON_RECONCILIATION'),
  created_at TEXT NOT NULL
);

CREATE TRIGGER person_student_profile_link_exclusive_insert_guard
BEFORE INSERT ON person_student_profile_links
WHEN EXISTS (
  SELECT 1 FROM person_student_profile_explicit_links
  WHERE student_profile_id=NEW.student_profile_id OR person_id=NEW.person_id
)
BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_ALREADY_LINKED'); END;

CREATE TRIGGER person_student_profile_explicit_link_exclusive_insert_guard
BEFORE INSERT ON person_student_profile_explicit_links
WHEN EXISTS (
  SELECT 1 FROM person_student_profile_links
  WHERE student_profile_id=NEW.student_profile_id OR person_id=NEW.person_id
)
BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_ALREADY_LINKED'); END;

CREATE TRIGGER person_student_profile_explicit_link_update_guard
BEFORE UPDATE ON person_student_profile_explicit_links
BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_IMMUTABLE'); END;

CREATE TRIGGER person_student_profile_explicit_link_delete_guard
BEFORE DELETE ON person_student_profile_explicit_links
BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_IMMUTABLE'); END;

CREATE TABLE person_parent_user_links (
  parent_user_id TEXT PRIMARY KEY NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  person_id TEXT NOT NULL UNIQUE REFERENCES persons(id) ON DELETE RESTRICT,
  link_source TEXT NOT NULL CHECK(link_source IN ('PARENT_PINORIA_PROVISIONING','EXPLICIT_PERSON_RECONCILIATION')),
  created_at TEXT NOT NULL
);

CREATE TRIGGER person_parent_user_link_update_guard
BEFORE UPDATE ON person_parent_user_links
BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_IMMUTABLE'); END;

CREATE TRIGGER person_parent_user_link_delete_guard
BEFORE DELETE ON person_parent_user_links
BEGIN SELECT RAISE(ABORT,'PERSON_RELATIONSHIP_IMMUTABLE'); END;
