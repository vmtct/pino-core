-- PAP-2211 / PAP-2269 / PAP-2270 — Person is the sole persisted demographic source.
-- No legacy demographic values are backfilled. Legacy staging rows are disposable mock data;
-- fresh canonical fixtures must be created through Person-linked actor commands. Do not ship
-- this destructive contract to Production without a separately approved data-reconciliation plan.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

ALTER TABLE persons ADD COLUMN full_name TEXT
  CHECK(full_name IS NULL OR length(trim(full_name)) BETWEEN 1 AND 160);
ALTER TABLE persons ADD COLUMN gender TEXT
  CHECK(gender IS NULL OR gender IN ('MALE','FEMALE'));
ALTER TABLE persons ADD COLUMN birth_year INTEGER
  CHECK(birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100);
ALTER TABLE persons ADD COLUMN birth_month INTEGER
  CHECK(birth_month IS NULL OR birth_month BETWEEN 1 AND 12);
ALTER TABLE persons ADD COLUMN birth_day INTEGER
  CHECK(birth_day IS NULL OR birth_day BETWEEN 1 AND 31);
ALTER TABLE persons ADD COLUMN birth_precision TEXT NOT NULL DEFAULT 'UNKNOWN'
  CHECK(birth_precision IN ('UNKNOWN','YEAR_ONLY','YEAR_MONTH','FULL_DATE')
    AND (
      (birth_precision='UNKNOWN' AND birth_year IS NULL AND birth_month IS NULL AND birth_day IS NULL)
      OR (birth_precision='YEAR_ONLY' AND birth_year IS NOT NULL AND birth_month IS NULL AND birth_day IS NULL)
      OR (birth_precision='YEAR_MONTH' AND birth_year IS NOT NULL AND birth_month BETWEEN 1 AND 12 AND birth_day IS NULL)
      OR (birth_precision='FULL_DATE' AND birth_year IS NOT NULL AND birth_month BETWEEN 1 AND 12
        AND birth_day BETWEEN 1 AND CASE
          WHEN birth_month IN (1,3,5,7,8,10,12) THEN 31
          WHEN birth_month IN (4,6,9,11) THEN 30
          WHEN birth_month=2 AND (birth_year%400=0 OR (birth_year%4=0 AND birth_year%100<>0)) THEN 29
          ELSE 28
        END)
    ));

-- Retire Student-owned demographics. Keep actor identity, lifecycle, provenance and audit metadata.
DROP TRIGGER IF EXISTS student_profile_archived_immutable;
DROP TRIGGER IF EXISTS student_birth_fact_correction_guard;
DROP TRIGGER IF EXISTS student_profile_delete_guard;
DROP TRIGGER IF EXISTS person_student_identity_cutover_insert_v0086;
DROP TABLE IF EXISTS student_birth_correction_intents;

CREATE TABLE student_profiles_v0202 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  source_registration_id TEXT CHECK(source_registration_id IS NULL OR
    (length(source_registration_id)=36 AND lower(source_registration_id)=source_registration_id AND substr(source_registration_id,15,1)='7')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version>=1)
);
INSERT INTO student_profiles_v0202(id,status,source_registration_id,created_at,updated_at,version)
SELECT id,status,source_registration_id,created_at,updated_at,version FROM student_profiles;
DROP TABLE student_profiles;
ALTER TABLE student_profiles_v0202 RENAME TO student_profiles;

CREATE UNIQUE INDEX idx_student_profiles_source_registration
  ON student_profiles(source_registration_id) WHERE source_registration_id IS NOT NULL;
CREATE TRIGGER student_profile_archived_immutable
BEFORE UPDATE ON student_profiles WHEN OLD.status='ARCHIVED'
BEGIN SELECT RAISE(ABORT,'ARCHIVED_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER student_profile_delete_guard
BEFORE DELETE ON student_profiles
BEGIN SELECT RAISE(ABORT,'CANONICAL_IDENTITY_DELETE_FORBIDDEN'); END;

-- Workforce email and employment data remain actor-owned; mobile is canonical on Person.
ALTER TABLE workforce_staff_members DROP COLUMN mobile;

-- Parent authentication and contacts remain keyed by parent_user_id.
ALTER TABLE parent_users DROP COLUMN display_name;

-- Guest demographics are now projected from the explicitly linked Person.
DROP TRIGGER IF EXISTS guest_intake_insert_guard;
DROP TRIGGER IF EXISTS guest_intake_update_guard;
DROP TRIGGER IF EXISTS guest_person_mobile_insert_guard;
DROP TRIGGER IF EXISTS guest_person_mobile_update_guard;
ALTER TABLE mytime_guest_profiles DROP COLUMN name;
ALTER TABLE mytime_guest_profiles DROP COLUMN gender;
ALTER TABLE mytime_guest_profiles DROP COLUMN phone;
ALTER TABLE mytime_guest_profiles DROP COLUMN birth_date;

CREATE TABLE person_birth_correction_intents (
  person_id TEXT PRIMARY KEY NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  expected_person_version INTEGER NOT NULL CHECK(expected_person_version>=1),
  expected_student_version INTEGER NOT NULL CHECK(expected_student_version>=1),
  birth_year INTEGER,
  birth_month INTEGER,
  birth_day INTEGER,
  birth_precision TEXT NOT NULL CHECK(birth_precision IN ('UNKNOWN','YEAR_ONLY','YEAR_MONTH','FULL_DATE'))
);

CREATE TRIGGER person_birth_fact_correction_guard
BEFORE UPDATE OF birth_year,birth_month,birth_day,birth_precision ON persons
WHEN (EXISTS(SELECT 1 FROM person_student_profile_links link WHERE link.person_id=OLD.id)
  OR EXISTS(SELECT 1 FROM person_student_profile_explicit_links link WHERE link.person_id=OLD.id))
  AND (
  (OLD.birth_year IS NOT NULL AND NEW.birth_year IS NOT OLD.birth_year)
  OR (OLD.birth_precision='YEAR_MONTH' AND (
    NEW.birth_precision NOT IN ('YEAR_MONTH','FULL_DATE') OR NEW.birth_month IS NOT OLD.birth_month
  ))
  OR (OLD.birth_precision='FULL_DATE' AND (
    NEW.birth_precision<>'FULL_DATE' OR NEW.birth_month IS NOT OLD.birth_month OR NEW.birth_day IS NOT OLD.birth_day
  ))
) AND NOT EXISTS (
  SELECT 1 FROM person_birth_correction_intents intent
  JOIN student_center_affiliations affiliation
    ON affiliation.student_profile_id=intent.student_profile_id AND affiliation.center_id=intent.center_id
  JOIN student_profiles student
    ON student.id=intent.student_profile_id AND student.version=intent.expected_student_version AND student.status<>'ARCHIVED'
  WHERE intent.person_id=OLD.id
    AND intent.expected_person_version=OLD.version
    AND NEW.version=OLD.version+1
    AND NEW.birth_year IS intent.birth_year
    AND NEW.birth_month IS intent.birth_month
    AND NEW.birth_day IS intent.birth_day
    AND NEW.birth_precision=intent.birth_precision
    AND (
      EXISTS(SELECT 1 FROM person_student_profile_links link
        WHERE link.student_profile_id=intent.student_profile_id AND link.person_id=intent.person_id)
      OR EXISTS(SELECT 1 FROM person_student_profile_explicit_links link
        WHERE link.student_profile_id=intent.student_profile_id AND link.person_id=intent.person_id)
    )
)
BEGIN SELECT RAISE(ABORT,'IDENTITY_BIRTH_PRECISION_INVALID'); END;

-- Read compatibility projections are views only: no actor table stores demographics.
CREATE VIEW student_profile_identity_view AS
SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,
  p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,
  s.created_at,s.updated_at,s.version
FROM student_profiles s
JOIN person_student_profile_links link ON link.student_profile_id=s.id
JOIN persons p ON p.id=link.person_id
UNION ALL
SELECT s.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,p.gender,p.mobile,
  p.birth_year,p.birth_month,p.birth_day,p.birth_precision,s.status,s.source_registration_id,
  s.created_at,s.updated_at,s.version
FROM student_profiles s
JOIN person_student_profile_explicit_links link ON link.student_profile_id=s.id
JOIN persons p ON p.id=link.person_id;

CREATE VIEW parent_user_identity_view AS
SELECT parent.id,p.id AS person_id,p.version AS person_version,p.full_name AS display_name,
  parent.status,parent.created_at,parent.updated_at,parent.version
FROM parent_users parent
LEFT JOIN person_parent_user_links link ON link.parent_user_id=parent.id
LEFT JOIN persons p ON p.id=link.person_id;

CREATE VIEW mytime_guest_identity_view AS
SELECT guest.id,guest.person_id,guest.center_id,p.full_name AS name,p.gender,p.mobile AS phone,
  CASE WHEN p.birth_precision='FULL_DATE'
    THEN printf('%04d-%02d-%02d',p.birth_year,p.birth_month,p.birth_day) ELSE NULL END AS birth_date,
  guest.email,guest.note,guest.version,guest.created_at,guest.created_by_user_id,guest.updated_at,
  guest.updated_by_user_id,guest.last_audit_event_id,guest.category,guest.guardian_parent_user_id,
  guest.guardian_relationship,p.version AS person_version,p.birth_year,p.birth_month,p.birth_day,
  p.birth_precision
FROM mytime_guest_profiles guest
JOIN persons p ON p.id=guest.person_id;

CREATE TRIGGER guest_person_mobile_insert_guard
BEFORE INSERT ON mytime_guest_profiles
WHEN NEW.category='ADULT'
  AND NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.mobile IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'GUEST_PERSON_MOBILE_REQUIRED'); END;

CREATE TRIGGER guest_person_mobile_update_guard
BEFORE UPDATE ON mytime_guest_profiles
WHEN NEW.category='ADULT'
  AND NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.mobile IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'GUEST_PERSON_MOBILE_REQUIRED'); END;

CREATE TRIGGER guest_intake_insert_guard
BEFORE INSERT ON mytime_guest_profiles
WHEN NEW.category NOT IN ('ADULT','MINOR')
  OR NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.full_name IS NOT NULL AND p.gender IS NOT NULL)
  OR (NEW.category='ADULT' AND (NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.mobile IS NOT NULL)
    OR NEW.guardian_parent_user_id IS NOT NULL OR NEW.guardian_relationship IS NOT NULL))
  OR (NEW.category='MINOR' AND (NEW.guardian_parent_user_id IS NULL OR NEW.guardian_relationship IS NULL OR NOT EXISTS (
    SELECT 1 FROM parent_users p JOIN centers c ON c.id=NEW.center_id AND c.status='active'
    WHERE p.id=NEW.guardian_parent_user_id AND p.status='ACTIVE'
      AND EXISTS(SELECT 1 FROM parent_contact_identifiers i WHERE i.parent_user_id=p.id AND i.identifier_type='PHONE' AND i.retired_at IS NULL)
      AND (EXISTS(SELECT 1 FROM parent_center_affiliations pa WHERE pa.parent_user_id=p.id AND pa.center_id=c.id AND pa.status='ACTIVE')
        OR EXISTS(SELECT 1 FROM guardian_relationships gr JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
          WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=NEW.updated_at
            AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>NEW.updated_at)
            AND (EXISTS(SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=c.id)
              OR EXISTS(SELECT 1 FROM subscriptions su JOIN enrollments en ON en.subscription_id=su.id
                JOIN running_classes rc ON rc.id=en.running_class_id
                WHERE su.student_profile_id=sp.id AND su.lifecycle='ACTIVE' AND rc.center_id=c.id
                  AND en.effective_from_local_date<=date(NEW.updated_at,'+7 hours')
                  AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>date(NEW.updated_at,'+7 hours'))))))
  )))
BEGIN SELECT RAISE(ABORT,'GUEST_INTAKE_INVALID'); END;

CREATE TRIGGER guest_intake_update_guard
BEFORE UPDATE ON mytime_guest_profiles
WHEN NEW.category NOT IN ('ADULT','MINOR')
  OR NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.full_name IS NOT NULL AND p.gender IS NOT NULL)
  OR (NEW.category='ADULT' AND (NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.mobile IS NOT NULL)
    OR NEW.guardian_parent_user_id IS NOT NULL OR NEW.guardian_relationship IS NOT NULL))
  OR (NEW.category='MINOR' AND (NEW.guardian_parent_user_id IS NULL OR NEW.guardian_relationship IS NULL OR NOT EXISTS (
    SELECT 1 FROM parent_users p JOIN centers c ON c.id=NEW.center_id AND c.status='active'
    WHERE p.id=NEW.guardian_parent_user_id AND p.status='ACTIVE'
      AND EXISTS(SELECT 1 FROM parent_contact_identifiers i WHERE i.parent_user_id=p.id AND i.identifier_type='PHONE' AND i.retired_at IS NULL)
      AND (EXISTS(SELECT 1 FROM parent_center_affiliations pa WHERE pa.parent_user_id=p.id AND pa.center_id=c.id AND pa.status='ACTIVE')
        OR EXISTS(SELECT 1 FROM guardian_relationships gr JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
          WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=NEW.updated_at
            AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>NEW.updated_at)
            AND (EXISTS(SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=c.id)
              OR EXISTS(SELECT 1 FROM subscriptions su JOIN enrollments en ON en.subscription_id=su.id
                JOIN running_classes rc ON rc.id=en.running_class_id
                WHERE su.student_profile_id=sp.id AND su.lifecycle='ACTIVE' AND rc.center_id=c.id
                  AND en.effective_from_local_date<=date(NEW.updated_at,'+7 hours')
                  AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>date(NEW.updated_at,'+7 hours'))))))
  )))
BEGIN SELECT RAISE(ABORT,'GUEST_INTAKE_INVALID'); END;

-- One Piner lifecycle account per Person. Credential/session state remains in PAP-1832 tables.
CREATE TABLE person_piner_accounts (
  person_id TEXT PRIMARY KEY NOT NULL REFERENCES persons(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','SUSPENDED','DISABLED')),
  created_center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  person_version_at_creation INTEGER NOT NULL CHECK(person_version_at_creation>=1),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version>=1)
);

CREATE TRIGGER person_piner_account_create_guard
BEFORE INSERT ON person_piner_accounts
WHEN NEW.status<>'ACTIVE'
  OR NOT EXISTS(SELECT 1 FROM persons p WHERE p.id=NEW.person_id AND p.version=NEW.person_version_at_creation)
  OR NOT EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.created_center_id AND c.status='active')
  OR NOT (
    EXISTS(
      SELECT 1 FROM student_profile_identity_view s
      JOIN student_center_affiliations a ON a.student_profile_id=s.id
      WHERE s.person_id=NEW.person_id AND s.status='ACTIVE' AND a.center_id=NEW.created_center_id
    )
    OR EXISTS(
      SELECT 1 FROM person_parent_user_links link
      JOIN parent_user_identity_view parent ON parent.id=link.parent_user_id AND parent.status='ACTIVE'
      WHERE link.person_id=NEW.person_id AND (
        EXISTS(SELECT 1 FROM parent_center_affiliations a WHERE a.parent_user_id=parent.id
          AND a.center_id=NEW.created_center_id AND a.status='ACTIVE')
        OR EXISTS(
          SELECT 1 FROM guardian_relationships guardian
          JOIN student_profile_identity_view student ON student.id=guardian.student_id AND student.status='ACTIVE'
          WHERE guardian.parent_user_id=parent.id AND guardian.status='ACTIVE'
            AND guardian.effective_from<=NEW.created_at
            AND (guardian.effective_until_exclusive IS NULL OR guardian.effective_until_exclusive>NEW.created_at)
            AND (
              EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=student.id
                AND a.center_id=NEW.created_center_id)
              OR EXISTS(
                SELECT 1 FROM subscriptions subscription
                JOIN enrollments enrollment ON enrollment.subscription_id=subscription.id
                JOIN running_classes class ON class.id=enrollment.running_class_id
                WHERE subscription.student_profile_id=student.id AND subscription.lifecycle='ACTIVE'
                  AND class.center_id=NEW.created_center_id
                  AND enrollment.effective_from_local_date<=date(NEW.created_at,'+7 hours')
                  AND (enrollment.effective_until_exclusive_local_date IS NULL
                    OR enrollment.effective_until_exclusive_local_date>date(NEW.created_at,'+7 hours'))
              )
            )
        )
      )
    )
    OR EXISTS(SELECT 1 FROM mytime_guest_profiles guest
      WHERE guest.person_id=NEW.person_id AND guest.center_id=NEW.created_center_id)
  )
BEGIN SELECT RAISE(ABORT,'PERSON_ACCOUNT_INELIGIBLE'); END;

CREATE TRIGGER person_piner_account_identity_guard
BEFORE UPDATE ON person_piner_accounts
WHEN NEW.person_id<>OLD.person_id OR NEW.created_center_id<>OLD.created_center_id
  OR NEW.created_at<>OLD.created_at OR NEW.created_by_user_id IS NOT OLD.created_by_user_id
  OR NEW.person_version_at_creation<>OLD.person_version_at_creation
  OR NEW.version<>OLD.version+1
  OR NEW.status NOT IN ('ACTIVE','SUSPENDED','DISABLED')
BEGIN SELECT RAISE(ABORT,'PERSON_ACCOUNT_IDENTITY_IMMUTABLE'); END;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
