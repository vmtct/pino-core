-- PAP-1787: BO Student birth date atomic inline update.
-- Core inserts and removes the exact correction in one D1 batch.
CREATE TABLE student_birth_correction_intents (
  student_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES student_profiles(id),
  center_id TEXT NOT NULL,
  expected_version INTEGER NOT NULL CHECK (expected_version >= 1),
  birth_year INTEGER,
  birth_month INTEGER,
  birth_day INTEGER,
  birth_precision TEXT NOT NULL
);

DROP TRIGGER student_birth_fact_correction_guard;

CREATE TRIGGER student_birth_fact_correction_guard
BEFORE UPDATE OF birth_year, birth_month, birth_day, birth_precision ON student_profiles
WHEN (
  (OLD.birth_year IS NOT NULL AND NEW.birth_year IS NOT OLD.birth_year)
  OR (OLD.birth_precision = 'YEAR_MONTH' AND (
    NEW.birth_precision NOT IN ('YEAR_MONTH', 'FULL_DATE')
    OR NEW.birth_month IS NOT OLD.birth_month
  ))
  OR (OLD.birth_precision = 'FULL_DATE' AND (
    NEW.birth_precision <> 'FULL_DATE'
    OR NEW.birth_month IS NOT OLD.birth_month
    OR NEW.birth_day IS NOT OLD.birth_day
  ))
) AND NOT EXISTS (
  SELECT 1
  FROM student_birth_correction_intents intent
  JOIN student_center_affiliations affiliation
    ON affiliation.student_profile_id = intent.student_profile_id
    AND affiliation.center_id = intent.center_id
  WHERE intent.student_profile_id = OLD.id
    AND intent.expected_version = OLD.version
    AND OLD.status <> 'ARCHIVED'
    AND NEW.version = OLD.version + 1
    AND NEW.birth_year IS intent.birth_year
    AND NEW.birth_month IS intent.birth_month
    AND NEW.birth_day IS intent.birth_day
    AND NEW.birth_precision = intent.birth_precision
)
BEGIN
  SELECT RAISE(ABORT, 'IDENTITY_BIRTH_PRECISION_INVALID');
END;
