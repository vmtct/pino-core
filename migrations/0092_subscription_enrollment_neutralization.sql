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
JOIN subscriptions s ON s.id=e.subscription_id AND s.lifecycle IN ('ACTIVE','DRAFT')
JOIN running_classes r ON r.id=e.running_class_id;

DROP TRIGGER running_class_enrollment_status_guard;
CREATE TRIGGER running_class_enrollment_status_guard BEFORE UPDATE OF status ON running_classes
WHEN NEW.status IN ('INACTIVE','ARCHIVED') AND OLD.status='ACTIVE' AND EXISTS (
  SELECT 1
  FROM enrollments e
  JOIN subscriptions s ON s.id=e.subscription_id
  WHERE e.running_class_id=OLD.id
    AND s.lifecycle IN ('ACTIVE','DRAFT')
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

-- Dated capacity follows the same commercial-authority lifecycle as recurring
-- capacity. DRAFT reservations remain capacity-bearing; terminal subscriptions do not.
DROP VIEW dated_capacity_breaches;
DROP VIEW dated_physical_demands;
CREATE VIEW dated_physical_demands AS
SELECT 'REGISTRATION' demand_type,r.id demand_id,r.session_id,s.running_class_id,s.learning_space_id,unixepoch(r.participation_starts_at_utc) starts_at_epoch,unixepoch(r.participation_ends_at_utc) ends_at_epoch
FROM registrations r JOIN sessions s ON s.id=r.session_id WHERE r.status='CONFIRMED' AND s.status='SCHEDULED'
UNION ALL
SELECT 'BOOKING',b.id,b.session_id,s.running_class_id,s.learning_space_id,unixepoch(b.participation_starts_at_utc),unixepoch(b.participation_ends_at_utc)
FROM bookings b JOIN sessions s ON s.id=b.session_id WHERE b.status='CONFIRMED' AND s.status='SCHEDULED'
UNION ALL
SELECT 'ENROLLMENT',min(e.id),s.id,s.running_class_id,s.learning_space_id,
  CASE WHEN s.delivery_topology='FLEXIBLE_STUDIO' THEN unixepoch(s.scheduled_starts_at)+((cast(substr(e.planned_entry_local_time,1,2) AS INTEGER)*60+cast(substr(e.planned_entry_local_time,4,2) AS INTEGER))-(cast(substr(s.scheduled_starts_local,12,2) AS INTEGER)*60+cast(substr(s.scheduled_starts_local,15,2) AS INTEGER)))*60 ELSE unixepoch(s.scheduled_starts_at) END,
  CASE WHEN s.delivery_topology='FLEXIBLE_STUDIO' THEN unixepoch(s.scheduled_starts_at)+((cast(substr(e.planned_entry_local_time,1,2) AS INTEGER)*60+cast(substr(e.planned_entry_local_time,4,2) AS INTEGER))-(cast(substr(s.scheduled_starts_local,12,2) AS INTEGER)*60+cast(substr(s.scheduled_starts_local,15,2) AS INTEGER))+e.planned_duration_minutes)*60 ELSE unixepoch(s.scheduled_ends_at) END
FROM sessions s JOIN enrollments e ON e.running_class_id=s.running_class_id JOIN subscriptions sub ON sub.id=e.subscription_id
WHERE s.status='SCHEDULED' AND sub.lifecycle IN ('ACTIVE','DRAFT')
  AND e.effective_from_local_date<=s.local_date AND (e.effective_until_exclusive_local_date IS NULL OR s.local_date<e.effective_until_exclusive_local_date)
  AND NOT EXISTS (SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=e.subscription_id AND p.cancelled_at IS NULL AND p.starts_on_local_date<=s.local_date AND (p.ends_before_local_date IS NULL OR s.local_date<p.ends_before_local_date))
  AND NOT EXISTS (SELECT 1 FROM bookings swap WHERE swap.student_profile_id=sub.student_profile_id AND swap.booking_basis='OCCURRENCE_SWAP' AND swap.status='CONFIRMED' AND swap.source_session_id=s.id)
GROUP BY s.id,e.seat_continuity_key;

CREATE VIEW dated_capacity_breaches AS
SELECT candidate.demand_type,candidate.demand_id,'RUNNING_CLASS' dimension FROM dated_physical_demands candidate JOIN sessions target ON target.id=candidate.session_id
WHERE target.hard_concurrent_capacity IS NOT NULL AND target.running_class_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM (SELECT candidate.starts_at_epoch event_at UNION SELECT d.starts_at_epoch FROM dated_physical_demands d WHERE d.session_id=candidate.session_id AND d.starts_at_epoch<candidate.ends_at_epoch AND candidate.starts_at_epoch<d.ends_at_epoch) events
  WHERE (SELECT count(*) FROM dated_physical_demands d WHERE d.session_id=candidate.session_id AND d.starts_at_epoch<=events.event_at AND events.event_at<d.ends_at_epoch)>target.hard_concurrent_capacity)
UNION ALL
SELECT candidate.demand_type,candidate.demand_id,'LEARNING_SPACE' FROM dated_physical_demands candidate JOIN sessions target ON target.id=candidate.session_id
WHERE target.learning_space_hard_concurrent_capacity IS NOT NULL AND target.learning_space_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM (SELECT candidate.starts_at_epoch event_at UNION SELECT d.starts_at_epoch FROM dated_physical_demands d WHERE d.learning_space_id=target.learning_space_id AND d.starts_at_epoch<candidate.ends_at_epoch AND candidate.starts_at_epoch<d.ends_at_epoch) events
  WHERE (SELECT count(*) FROM dated_physical_demands d WHERE d.learning_space_id=target.learning_space_id AND d.starts_at_epoch<=events.event_at AND events.event_at<d.ends_at_epoch)>target.learning_space_hard_concurrent_capacity);
