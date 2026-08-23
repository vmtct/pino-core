-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE student_profiles (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  birth_year INTEGER NOT NULL CHECK (birth_year BETWEEN 1900 AND 2100),
  birth_month INTEGER NOT NULL CHECK (birth_month BETWEEN 1 AND 12),
  birth_day INTEGER,
  birth_precision TEXT NOT NULL CHECK (birth_precision IN ('YEAR_MONTH', 'FULL_DATE')),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
  source_registration_id TEXT CHECK (source_registration_id IS NULL OR (length(source_registration_id) = 36 AND lower(source_registration_id) = source_registration_id AND substr(source_registration_id, 15, 1) = '7')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  CHECK (
    (birth_precision = 'YEAR_MONTH' AND birth_day IS NULL)
    OR
    (birth_precision = 'FULL_DATE' AND birth_day BETWEEN 1 AND CASE
      WHEN birth_month IN (1, 3, 5, 7, 8, 10, 12) THEN 31
      WHEN birth_month IN (4, 6, 9, 11) THEN 30
      WHEN birth_month = 2 AND (birth_year % 400 = 0 OR (birth_year % 4 = 0 AND birth_year % 100 <> 0)) THEN 29
      ELSE 28
    END)
  )
);

CREATE TABLE parent_users (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  display_name TEXT CHECK (display_name IS NULL OR length(trim(display_name)) BETWEEN 1 AND 160),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1)
);

CREATE TABLE parent_contact_identifiers (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  identifier_type TEXT NOT NULL CHECK (identifier_type IN ('PHONE', 'EMAIL')),
  normalized_value TEXT NOT NULL CHECK (length(normalized_value) BETWEEN 3 AND 320),
  is_primary INTEGER NOT NULL CHECK (is_primary IN (0, 1)),
  verified_at TEXT,
  created_at TEXT NOT NULL,
  retired_at TEXT,
  CHECK (verified_at IS NULL OR verified_at >= created_at),
  CHECK (retired_at IS NULL OR retired_at >= created_at),
  CHECK (
    (identifier_type = 'EMAIL' AND normalized_value = lower(normalized_value) AND instr(normalized_value, '@') > 1)
    OR
    (identifier_type = 'PHONE' AND substr(normalized_value, 1, 1) = '+' AND length(normalized_value) BETWEEN 9 AND 16 AND ltrim(substr(normalized_value, 2), '0123456789') = '')
  )
);

CREATE UNIQUE INDEX idx_parent_contact_identifiers_value
  ON parent_contact_identifiers(identifier_type, normalized_value);

CREATE UNIQUE INDEX idx_parent_contact_identifiers_active_primary
  ON parent_contact_identifiers(parent_user_id, identifier_type)
  WHERE is_primary = 1 AND retired_at IS NULL;

CREATE INDEX idx_parent_contact_identifiers_parent
  ON parent_contact_identifiers(parent_user_id, retired_at, identifier_type);

CREATE TABLE guardian_relationships (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  student_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  relationship_type TEXT NOT NULL CHECK (relationship_type IN ('PARENT', 'GUARDIAN', 'OTHER')),
  is_primary_guardian INTEGER NOT NULL CHECK (is_primary_guardian IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'ENDED')),
  effective_from TEXT NOT NULL,
  effective_until_exclusive TEXT,
  source_registration_id TEXT CHECK (source_registration_id IS NULL OR (length(source_registration_id) = 36 AND lower(source_registration_id) = source_registration_id AND substr(source_registration_id, 15, 1) = '7')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  CHECK (effective_until_exclusive IS NULL OR effective_until_exclusive > effective_from),
  CHECK (status = 'ACTIVE' OR effective_until_exclusive IS NOT NULL)
);

CREATE INDEX idx_guardian_relationships_student_effective
  ON guardian_relationships(student_id, effective_from, effective_until_exclusive);

CREATE INDEX idx_guardian_relationships_parent_effective
  ON guardian_relationships(parent_user_id, effective_from, effective_until_exclusive);

CREATE TRIGGER guardian_relationship_overlap_insert
BEFORE INSERT ON guardian_relationships
WHEN EXISTS (
  SELECT 1 FROM guardian_relationships existing
  WHERE existing.student_id = NEW.student_id
    AND existing.parent_user_id = NEW.parent_user_id
    AND NEW.effective_from < COALESCE(existing.effective_until_exclusive, '9999-12-31T23:59:59.999Z')
    AND existing.effective_from < COALESCE(NEW.effective_until_exclusive, '9999-12-31T23:59:59.999Z')
)
BEGIN
  SELECT RAISE(ABORT, 'IDENTITY_GUARDIAN_CONFLICT');
END;

CREATE TRIGGER guardian_relationship_overlap_update
BEFORE UPDATE OF student_id, parent_user_id, effective_from, effective_until_exclusive ON guardian_relationships
WHEN EXISTS (
  SELECT 1 FROM guardian_relationships existing
  WHERE existing.id <> OLD.id
    AND existing.student_id = NEW.student_id
    AND existing.parent_user_id = NEW.parent_user_id
    AND NEW.effective_from < COALESCE(existing.effective_until_exclusive, '9999-12-31T23:59:59.999Z')
    AND existing.effective_from < COALESCE(NEW.effective_until_exclusive, '9999-12-31T23:59:59.999Z')
)
BEGIN
  SELECT RAISE(ABORT, 'IDENTITY_GUARDIAN_CONFLICT');
END;

CREATE TRIGGER guardian_primary_overlap_insert
BEFORE INSERT ON guardian_relationships
WHEN NEW.is_primary_guardian = 1 AND EXISTS (
  SELECT 1 FROM guardian_relationships existing
  WHERE existing.student_id = NEW.student_id
    AND existing.is_primary_guardian = 1
    AND NEW.effective_from < COALESCE(existing.effective_until_exclusive, '9999-12-31T23:59:59.999Z')
    AND existing.effective_from < COALESCE(NEW.effective_until_exclusive, '9999-12-31T23:59:59.999Z')
)
BEGIN
  SELECT RAISE(ABORT, 'IDENTITY_PRIMARY_GUARDIAN_CONFLICT');
END;

CREATE TRIGGER guardian_primary_overlap_update
BEFORE UPDATE OF student_id, is_primary_guardian, effective_from, effective_until_exclusive ON guardian_relationships
WHEN NEW.is_primary_guardian = 1 AND EXISTS (
  SELECT 1 FROM guardian_relationships existing
  WHERE existing.id <> OLD.id
    AND existing.student_id = NEW.student_id
    AND existing.is_primary_guardian = 1
    AND NEW.effective_from < COALESCE(existing.effective_until_exclusive, '9999-12-31T23:59:59.999Z')
    AND existing.effective_from < COALESCE(NEW.effective_until_exclusive, '9999-12-31T23:59:59.999Z')
)
BEGIN
  SELECT RAISE(ABORT, 'IDENTITY_PRIMARY_GUARDIAN_CONFLICT');
END;

CREATE TABLE house_memberships (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  student_id TEXT NOT NULL UNIQUE REFERENCES student_profiles(id) ON DELETE RESTRICT,
  joined_at TEXT NOT NULL,
  source_attendance_id TEXT NOT NULL UNIQUE CHECK (length(source_attendance_id) = 36 AND lower(source_attendance_id) = source_attendance_id AND substr(source_attendance_id, 15, 1) = '7'),
  source_registration_id TEXT CHECK (source_registration_id IS NULL OR (length(source_registration_id) = 36 AND lower(source_registration_id) = source_registration_id AND substr(source_registration_id, 15, 1) = '7')),
  created_at TEXT NOT NULL
);

CREATE TRIGGER student_profile_archived_immutable
BEFORE UPDATE ON student_profiles
WHEN OLD.status = 'ARCHIVED'
BEGIN
  SELECT RAISE(ABORT, 'ARCHIVED_IDENTITY_IMMUTABLE');
END;

CREATE TRIGGER student_birth_fact_correction_guard
BEFORE UPDATE OF birth_year, birth_month, birth_day, birth_precision ON student_profiles
WHEN NEW.birth_year <> OLD.birth_year
  OR NEW.birth_month <> OLD.birth_month
  OR (OLD.birth_precision = 'FULL_DATE' AND (
    NEW.birth_precision <> 'FULL_DATE'
    OR NEW.birth_day IS NOT OLD.birth_day
  ))
BEGIN
  SELECT RAISE(ABORT, 'IDENTITY_BIRTH_PRECISION_INVALID');
END;

CREATE TRIGGER parent_user_archived_immutable
BEFORE UPDATE ON parent_users
WHEN OLD.status = 'ARCHIVED'
BEGIN
  SELECT RAISE(ABORT, 'ARCHIVED_IDENTITY_IMMUTABLE');
END;

CREATE TRIGGER student_profile_delete_guard
BEFORE DELETE ON student_profiles
BEGIN
  SELECT RAISE(ABORT, 'CANONICAL_IDENTITY_DELETE_FORBIDDEN');
END;

CREATE TRIGGER parent_user_delete_guard
BEFORE DELETE ON parent_users
BEGIN
  SELECT RAISE(ABORT, 'CANONICAL_IDENTITY_DELETE_FORBIDDEN');
END;

CREATE TRIGGER parent_contact_identifier_delete_guard
BEFORE DELETE ON parent_contact_identifiers
BEGIN
  SELECT RAISE(ABORT, 'CANONICAL_IDENTITY_DELETE_FORBIDDEN');
END;

CREATE TRIGGER guardian_relationship_delete_guard
BEFORE DELETE ON guardian_relationships
BEGIN
  SELECT RAISE(ABORT, 'CANONICAL_IDENTITY_DELETE_FORBIDDEN');
END;

CREATE TRIGGER house_membership_delete_guard
BEFORE DELETE ON house_memberships
BEGIN
  SELECT RAISE(ABORT, 'HOUSE_MEMBERSHIP_IMMUTABLE');
END;
