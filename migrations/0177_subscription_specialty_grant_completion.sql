-- PAP-1522 / PAP-1518 + PAP-1519; Epic PAP-1491 SPEC-UNLOCK.
-- MIG-0177: Subscription-owned V1 Specialty Grant & manual Completion.
-- Owner is the immutable canonical Subscription (Student, Center, Path).
-- No legacy backfill/transfer; no MissionResult, Payment, or Production write.
PRAGMA foreign_keys = ON;

CREATE TABLE subscription_specialty_grants (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  specialty_id TEXT NOT NULL REFERENCES learning_specialties_v2(id) ON DELETE RESTRICT,
  effective_from_local_date TEXT NOT NULL
    CHECK(length(effective_from_local_date)=10
      AND effective_from_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
      AND date(effective_from_local_date) IS NOT NULL
      AND date(effective_from_local_date)=effective_from_local_date),
  completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0,1)),
  completed_at TEXT,
  completed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  UNIQUE(subscription_id,specialty_id),
  CHECK((completed=0 AND completed_at IS NULL AND completed_by_user_id IS NULL)
    OR (completed=1 AND completed_at IS NOT NULL AND completed_by_user_id IS NOT NULL))
);
CREATE INDEX idx_subscription_specialty_grants_subscription
  ON subscription_specialty_grants(subscription_id,effective_from_local_date,specialty_id);
CREATE INDEX idx_subscription_specialty_grants_specialty
  ON subscription_specialty_grants(specialty_id,subscription_id);

-- Atomic guard against TOCTOU: the BO command's preflight is never enough.
-- Ignore all legacy Subscriptions without a durable owning Center.
CREATE TRIGGER subscription_specialty_grant_subject_guard
BEFORE INSERT ON subscription_specialty_grants
WHEN NOT EXISTS (
  SELECT 1 FROM subscriptions s
  JOIN centers c ON c.id=s.center_id AND c.status='active'
  JOIN student_profiles sp ON sp.id=s.student_profile_id AND sp.status='ACTIVE'
  JOIN student_center_affiliations a
    ON a.student_profile_id=s.student_profile_id AND a.center_id=s.center_id
  JOIN learning_specialties_v2 v2 ON v2.id=NEW.specialty_id
    AND v2.status='ACTIVE' AND v2.path_program_id=s.path_program_id
  WHERE s.id=NEW.subscription_id AND s.lifecycle='ACTIVE'
    AND s.service_starts_on IS NOT NULL
    AND s.service_starts_on<=NEW.effective_from_local_date
    AND (s.contractual_ends_on IS NULL
      OR NEW.effective_from_local_date<=s.contractual_ends_on)
)
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SPECIALTY_GRANT_SUBJECT_INVALID'); END;

-- All prerequisites must already be completed within THIS exact Subscription.
-- No Student-wide OR, inherited Grant, or MissionResult-derived completion.
CREATE TRIGGER subscription_specialty_grant_prerequisite_guard
BEFORE INSERT ON subscription_specialty_grants
WHEN EXISTS (
  SELECT 1 FROM learning_specialty_v2_prerequisites prereq
  WHERE prereq.specialty_id=NEW.specialty_id
    AND NOT EXISTS (
      SELECT 1 FROM subscription_specialty_grants done
      WHERE done.subscription_id=NEW.subscription_id
        AND done.specialty_id=prereq.prerequisite_specialty_id
        AND done.completed=1
        AND done.effective_from_local_date<=NEW.effective_from_local_date
    )
)
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SPECIALTY_PREREQUISITES_INCOMPLETE'); END;

CREATE TRIGGER subscription_specialty_grant_identity_immutable
BEFORE UPDATE ON subscription_specialty_grants
WHEN NEW.id IS NOT OLD.id
  OR NEW.subscription_id IS NOT OLD.subscription_id
  OR NEW.specialty_id IS NOT OLD.specialty_id
  OR NEW.effective_from_local_date IS NOT OLD.effective_from_local_date
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.created_by_user_id IS NOT OLD.created_by_user_id
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SPECIALTY_IDENTITY_IMMUTABLE'); END;

-- Only manual Completion can change on a Grant. Every genuine correction
-- consumes exactly one CAS version and actor/time audit update.
CREATE TRIGGER subscription_specialty_grant_completion_cas
BEFORE UPDATE ON subscription_specialty_grants
WHEN NEW.completed=OLD.completed OR NEW.version<>OLD.version+1
  OR NEW.updated_at<=OLD.updated_at OR NEW.updated_by_user_id IS NULL
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SPECIALTY_COMPLETION_CAS_REQUIRED'); END;

-- Founder-approved FSG0: never revoke prerequisite Completion while a
-- dependent Specialty Grant still exists in the same Subscription.
CREATE TRIGGER subscription_specialty_grant_uncheck_dependents
BEFORE UPDATE OF completed ON subscription_specialty_grants
WHEN OLD.completed=1 AND NEW.completed=0
  AND EXISTS (
    SELECT 1 FROM subscription_specialty_grants child
    JOIN learning_specialty_v2_prerequisites prereq
      ON prereq.specialty_id=child.specialty_id
    WHERE child.subscription_id=OLD.subscription_id
      AND prereq.prerequisite_specialty_id=OLD.specialty_id
  )
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SPECIALTY_DEPENDENT_GRANT_CONFLICT'); END;

CREATE TRIGGER subscription_specialty_grant_no_delete
BEFORE DELETE ON subscription_specialty_grants
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SPECIALTY_GRANT_DELETE_DENIED'); END;

CREATE TABLE subscription_specialty_grant_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  grant_id TEXT NOT NULL REFERENCES subscription_specialty_grants(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('GRANT_CREATED','COMPLETION_CHECKED','COMPLETION_UNCHECKED')),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  resulting_version INTEGER NOT NULL CHECK(resulting_version>=1),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  occurred_at TEXT NOT NULL,
  UNIQUE(grant_id,resulting_version)
);
CREATE INDEX idx_subscription_specialty_grant_events
  ON subscription_specialty_grant_events(grant_id,occurred_at,id);
CREATE TRIGGER subscription_specialty_grant_events_no_update
BEFORE UPDATE ON subscription_specialty_grant_events
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SPECIALTY_EVENT_IMMUTABLE'); END;
CREATE TRIGGER subscription_specialty_grant_events_no_delete
BEFORE DELETE ON subscription_specialty_grant_events
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_SPECIALTY_EVENT_IMMUTABLE'); END;
