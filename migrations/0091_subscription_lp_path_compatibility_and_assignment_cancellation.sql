PRAGMA foreign_keys = ON;

-- Preserve existing separate Little Piner Art and Little Piner Piano commercial Path IDs.
-- This migration only introduces activation and cancellation safety.

ALTER TABLE subscriptions ADD COLUMN activation_requires_placement INTEGER NOT NULL DEFAULT 0 CHECK (activation_requires_placement IN (0,1));

ALTER TABLE enrollments ADD COLUMN cancelled_before_start_at TEXT;
ALTER TABLE enrollments ADD COLUMN cancelled_before_start_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT;
ALTER TABLE enrollments ADD COLUMN prestart_cancellation_reason TEXT
  CHECK (prestart_cancellation_reason IS NULL OR length(trim(prestart_cancellation_reason)) BETWEEN 1 AND 500);

DROP VIEW enrollment_recurring_demands;
CREATE VIEW enrollment_recurring_demands AS
SELECT e.id,e.subscription_id,e.running_class_id,r.learning_space_id,r.weekday_iso,
  CASE WHEN r.delivery_topology='FLEXIBLE_STUDIO' THEN e.planned_entry_local_time ELSE r.window_starts_local END interval_starts_local,
  CASE WHEN r.delivery_topology='FLEXIBLE_STUDIO' THEN strftime('%H:%M',e.planned_entry_local_time,'+'||e.planned_duration_minutes||' minutes') ELSE r.window_ends_local END interval_ends_local,
  e.effective_from_local_date,e.effective_until_exclusive_local_date,e.seat_continuity_key
FROM enrollments e JOIN running_classes r ON r.id=e.running_class_id
WHERE e.cancelled_before_start_at IS NULL;

DROP TRIGGER enrollment_shape_insert;
CREATE TRIGGER enrollment_shape_insert BEFORE INSERT ON enrollments
WHEN NOT EXISTS (
  SELECT 1 FROM subscriptions s JOIN running_classes r ON r.id=NEW.running_class_id
  WHERE s.id=NEW.subscription_id
    AND s.path_program_id=r.path_program_id
    AND s.lifecycle IN ('DRAFT','ACTIVE') AND r.status='ACTIVE'
    AND ((r.delivery_topology='FLEXIBLE_STUDIO' AND NEW.planned_entry_local_time IS NOT NULL AND NEW.planned_duration_minutes IS NOT NULL
      AND NEW.planned_entry_local_time>=r.window_starts_local
      AND strftime('%H:%M',NEW.planned_entry_local_time,'+'||NEW.planned_duration_minutes||' minutes')<=r.window_ends_local)
      OR (r.delivery_topology IN ('FIXED_COHORT','OVERLAPPING_COHORT') AND NEW.planned_entry_local_time IS NULL AND NEW.planned_duration_minutes IS NULL))
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_INVALID_PLACEMENT'); END;

DROP TRIGGER enrollment_update_guard;
CREATE TRIGGER enrollment_update_guard BEFORE UPDATE ON enrollments
WHEN NOT (
  (
    NEW.effective_until_exclusive_local_date IS NOT NULL
    AND (OLD.effective_until_exclusive_local_date IS NULL OR NEW.effective_until_exclusive_local_date<OLD.effective_until_exclusive_local_date)
    AND NEW.subscription_id=OLD.subscription_id AND NEW.running_class_id=OLD.running_class_id
    AND NEW.effective_from_local_date=OLD.effective_from_local_date
    AND NEW.planned_entry_local_time IS OLD.planned_entry_local_time AND NEW.planned_duration_minutes IS OLD.planned_duration_minutes
    AND NEW.predecessor_enrollment_id IS OLD.predecessor_enrollment_id AND NEW.seat_continuity_key=OLD.seat_continuity_key
    AND NEW.transition_kind IS OLD.transition_kind
    AND NEW.cancelled_before_start_at IS OLD.cancelled_before_start_at
    AND NEW.cancelled_before_start_by_user_id IS OLD.cancelled_before_start_by_user_id
    AND NEW.prestart_cancellation_reason IS OLD.prestart_cancellation_reason
    AND NEW.version=OLD.version+1
  )
  OR
  (
    OLD.cancelled_before_start_at IS NULL
    AND NEW.cancelled_before_start_at IS NOT NULL
    AND NEW.cancelled_before_start_by_user_id IS NOT NULL
    AND NEW.prestart_cancellation_reason IS NOT NULL
    AND NEW.subscription_id=OLD.subscription_id AND NEW.running_class_id=OLD.running_class_id
    AND NEW.effective_from_local_date=OLD.effective_from_local_date
    AND NEW.effective_until_exclusive_local_date IS OLD.effective_until_exclusive_local_date
    AND NEW.planned_entry_local_time IS OLD.planned_entry_local_time AND NEW.planned_duration_minutes IS OLD.planned_duration_minutes
    AND NEW.predecessor_enrollment_id IS OLD.predecessor_enrollment_id AND NEW.seat_continuity_key=OLD.seat_continuity_key
    AND NEW.transition_kind IS OLD.transition_kind
    AND NEW.ended_at IS OLD.ended_at AND NEW.ended_by_user_id IS OLD.ended_by_user_id AND NEW.end_reason IS OLD.end_reason
    AND NEW.version=OLD.version+1
  )
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_HISTORY_IMMUTABLE'); END;

DROP TRIGGER running_class_enrollment_status_guard;
CREATE TRIGGER running_class_enrollment_status_guard BEFORE UPDATE OF status ON running_classes
WHEN NEW.status IN ('INACTIVE','ARCHIVED') AND OLD.status='ACTIVE' AND EXISTS (
  SELECT 1 FROM enrollments e WHERE e.running_class_id=OLD.id AND e.cancelled_before_start_at IS NULL
    AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date('now'))
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_CAPACITY_CHANGE_CONFLICT'); END;


-- A pre-start cancelled enrollment is historical only and must not consume
-- the subscription's weekly placement commitment.
DROP TRIGGER enrollment_commitment_insert;
CREATE TRIGGER enrollment_commitment_insert AFTER INSERT ON enrollments
WHEN EXISTS (
  SELECT 1 FROM (
    SELECT effective_from_local_date d FROM enrollments WHERE subscription_id=NEW.subscription_id
    UNION SELECT NEW.effective_from_local_date
  ) points
  JOIN subscriptions s ON s.id=NEW.subscription_id
  WHERE (
    SELECT count(*) FROM enrollments e
    WHERE e.subscription_id=NEW.subscription_id
      AND e.cancelled_before_start_at IS NULL
      AND e.effective_from_local_date<=points.d
      AND (e.effective_until_exclusive_local_date IS NULL OR points.d<e.effective_until_exclusive_local_date)
  )>s.weekly_session_commitment
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_COMMITMENT_EXCEEDED'); END;

-- Deferred billing sales must remain DRAFT until every committed weekly seat
-- has a live enrollment at the selected service start date.
CREATE TRIGGER subscription_activation_placement_guard BEFORE UPDATE OF lifecycle ON subscriptions
WHEN OLD.lifecycle='DRAFT' AND NEW.lifecycle='ACTIVE' AND OLD.activation_requires_placement=1
  AND (SELECT count(*) FROM enrollments e
       WHERE e.subscription_id=NEW.id AND e.cancelled_before_start_at IS NULL
         AND e.effective_from_local_date<=NEW.service_starts_on
         AND (e.effective_until_exclusive_local_date IS NULL OR NEW.service_starts_on<e.effective_until_exclusive_local_date))
      <> NEW.weekly_session_commitment
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_COMMITMENT_EXCEEDED'); END;
