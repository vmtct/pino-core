-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

CREATE TABLE student_profiles_v39 (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  birth_year INTEGER CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100),
  birth_month INTEGER CHECK (birth_month IS NULL OR birth_month BETWEEN 1 AND 12),
  birth_day INTEGER,
  birth_precision TEXT NOT NULL CHECK (birth_precision IN ('UNKNOWN', 'YEAR_ONLY', 'YEAR_MONTH', 'FULL_DATE')),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
  source_registration_id TEXT CHECK (source_registration_id IS NULL OR (length(source_registration_id) = 36 AND lower(source_registration_id) = source_registration_id AND substr(source_registration_id, 15, 1) = '7')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  CHECK (
    (birth_precision = 'UNKNOWN' AND birth_year IS NULL AND birth_month IS NULL AND birth_day IS NULL)
    OR
    (birth_precision = 'YEAR_ONLY' AND birth_year IS NOT NULL AND birth_month IS NULL AND birth_day IS NULL)
    OR
    (birth_precision = 'YEAR_MONTH' AND birth_year IS NOT NULL AND birth_month BETWEEN 1 AND 12 AND birth_day IS NULL)
    OR
    (birth_precision = 'FULL_DATE' AND birth_year IS NOT NULL AND birth_month BETWEEN 1 AND 12 AND birth_day BETWEEN 1 AND CASE
      WHEN birth_month IN (1, 3, 5, 7, 8, 10, 12) THEN 31
      WHEN birth_month IN (4, 6, 9, 11) THEN 30
      WHEN birth_month = 2 AND (birth_year % 400 = 0 OR (birth_year % 4 = 0 AND birth_year % 100 <> 0)) THEN 29
      ELSE 28
    END)
  )
);

INSERT INTO student_profiles_v39 SELECT * FROM student_profiles;
DROP TABLE student_profiles;
ALTER TABLE student_profiles_v39 RENAME TO student_profiles;

CREATE UNIQUE INDEX idx_student_profiles_source_registration
  ON student_profiles(source_registration_id)
  WHERE source_registration_id IS NOT NULL;

CREATE TRIGGER student_profile_archived_immutable
BEFORE UPDATE ON student_profiles
WHEN OLD.status = 'ARCHIVED'
BEGIN
  SELECT RAISE(ABORT, 'ARCHIVED_IDENTITY_IMMUTABLE');
END;

CREATE TRIGGER student_birth_fact_correction_guard
BEFORE UPDATE OF birth_year, birth_month, birth_day, birth_precision ON student_profiles
WHEN (OLD.birth_year IS NOT NULL AND NEW.birth_year IS NOT OLD.birth_year)
  OR (OLD.birth_precision = 'YEAR_MONTH' AND (
    NEW.birth_precision NOT IN ('YEAR_MONTH', 'FULL_DATE')
    OR NEW.birth_month IS NOT OLD.birth_month
  ))
  OR (OLD.birth_precision = 'FULL_DATE' AND (
    NEW.birth_precision <> 'FULL_DATE'
    OR NEW.birth_month IS NOT OLD.birth_month
    OR NEW.birth_day IS NOT OLD.birth_day
  ))
BEGIN
  SELECT RAISE(ABORT, 'IDENTITY_BIRTH_PRECISION_INVALID');
END;

CREATE TRIGGER student_profile_delete_guard
BEFORE DELETE ON student_profiles
BEGIN
  SELECT RAISE(ABORT, 'CANONICAL_IDENTITY_DELETE_FORBIDDEN');
END;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
