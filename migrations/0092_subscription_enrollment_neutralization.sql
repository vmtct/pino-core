-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

-- Operational capacity follows active commercial authority. Historical Enrollment
-- rows remain immutable/auditable after Subscription cancellation.
DROP VIEW enrollment_recurring_demands;
CREATE VIEW enrollment_recurring_demands AS
SELECT e.id,e.subscription_id,e.running_class_id,r.learning_space_id,r.weekday_iso,
  CASE WHEN r.delivery_topology='FLEXIBLE_STUDIO' THEN e.planned_entry_local_time ELSE r.window_starts_local END interval_starts_local,
  CASE WHEN r.delivery_topology='FLEXIBLE_STUDIO' THEN strftime('%H:%M',e.planned_entry_local_time,'+'||e.planned_duration_minutes||' minutes') ELSE r.window_ends_local END interval_ends_local,
  e.effective_from_local_date,e.effective_until_exclusive_local_date,e.seat_continuity_key
FROM enrollments e
JOIN subscriptions s ON s.id=e.subscription_id AND s.lifecycle='ACTIVE'
JOIN running_classes r ON r.id=e.running_class_id;

DROP TRIGGER running_class_enrollment_status_guard;
CREATE TRIGGER running_class_enrollment_status_guard BEFORE UPDATE OF status ON running_classes
WHEN NEW.status IN ('INACTIVE','ARCHIVED') AND OLD.status='ACTIVE' AND EXISTS (
  SELECT 1
  FROM enrollments e
  JOIN subscriptions s ON s.id=e.subscription_id
  WHERE e.running_class_id=OLD.id
    AND s.lifecycle='ACTIVE'
    AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date('now'))
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_CAPACITY_CHANGE_CONFLICT'); END;

-- Close the precheck/commit race: a stale placement command may have resolved an
-- ACTIVE/DRAFT Subscription before neutralization, but it must not insert after
-- the Subscription lifecycle has become terminal.
CREATE TRIGGER enrollment_subscription_lifecycle_insert_guard BEFORE INSERT ON enrollments
WHEN NOT EXISTS (
  SELECT 1 FROM subscriptions s
  WHERE s.id=NEW.subscription_id AND s.lifecycle IN ('ACTIVE','DRAFT')
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_SUBSCRIPTION_INVALID_STATE'); END;
