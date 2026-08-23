-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE enrollments (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  effective_from_local_date TEXT NOT NULL CHECK (effective_from_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(effective_from_local_date)=effective_from_local_date),
  effective_until_exclusive_local_date TEXT CHECK (effective_until_exclusive_local_date IS NULL OR (date(effective_until_exclusive_local_date)=effective_until_exclusive_local_date AND effective_from_local_date<effective_until_exclusive_local_date)),
  planned_entry_local_time TEXT CHECK (planned_entry_local_time IS NULL OR planned_entry_local_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  planned_duration_minutes INTEGER CHECK (planned_duration_minutes IS NULL OR planned_duration_minutes>0),
  predecessor_enrollment_id TEXT REFERENCES enrollments(id) ON DELETE RESTRICT,
  seat_continuity_key TEXT NOT NULL CHECK (length(seat_continuity_key)=36 AND lower(seat_continuity_key)=seat_continuity_key AND substr(seat_continuity_key,15,1)='7'),
  transition_kind TEXT CHECK (transition_kind IS NULL OR transition_kind IN ('RENEWAL_CONTINUITY','SCHEDULE_TRANSFER')),
  ended_at TEXT,
  ended_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  end_reason TEXT CHECK (end_reason IS NULL OR length(trim(end_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  UNIQUE(predecessor_enrollment_id),
  CHECK (predecessor_enrollment_id IS NULL OR predecessor_enrollment_id<>id),
  CHECK ((predecessor_enrollment_id IS NULL AND transition_kind IS NULL) OR (predecessor_enrollment_id IS NOT NULL AND transition_kind IS NOT NULL)),
  CHECK ((effective_until_exclusive_local_date IS NULL AND ended_at IS NULL AND ended_by_user_id IS NULL AND end_reason IS NULL) OR (effective_until_exclusive_local_date IS NOT NULL AND ((ended_at IS NULL AND ended_by_user_id IS NULL AND end_reason IS NULL) OR (ended_at IS NOT NULL AND ended_by_user_id IS NOT NULL AND end_reason IS NOT NULL))))
);
CREATE INDEX idx_enrollments_subscription_effective ON enrollments(subscription_id,effective_from_local_date,effective_until_exclusive_local_date);
CREATE INDEX idx_enrollments_class_effective ON enrollments(running_class_id,effective_from_local_date,effective_until_exclusive_local_date);
CREATE INDEX idx_enrollments_continuity ON enrollments(seat_continuity_key,running_class_id,effective_from_local_date);

CREATE VIEW enrollment_recurring_demands AS
SELECT e.id,e.subscription_id,e.running_class_id,r.learning_space_id,r.weekday_iso,
  CASE WHEN r.delivery_topology='FLEXIBLE_STUDIO' THEN e.planned_entry_local_time ELSE r.window_starts_local END interval_starts_local,
  CASE WHEN r.delivery_topology='FLEXIBLE_STUDIO' THEN strftime('%H:%M',e.planned_entry_local_time,'+'||e.planned_duration_minutes||' minutes') ELSE r.window_ends_local END interval_ends_local,
  e.effective_from_local_date,e.effective_until_exclusive_local_date,e.seat_continuity_key
FROM enrollments e JOIN running_classes r ON r.id=e.running_class_id;

CREATE TRIGGER enrollment_shape_insert BEFORE INSERT ON enrollments
WHEN NOT EXISTS (
  SELECT 1 FROM subscriptions s JOIN running_classes r ON r.id=NEW.running_class_id
  WHERE s.id=NEW.subscription_id AND s.path_program_id=r.path_program_id AND s.lifecycle IN ('DRAFT','ACTIVE') AND r.status='ACTIVE'
    AND ((r.delivery_topology='FLEXIBLE_STUDIO' AND NEW.planned_entry_local_time IS NOT NULL AND NEW.planned_duration_minutes IS NOT NULL
      AND NEW.planned_entry_local_time>=r.window_starts_local
      AND strftime('%H:%M',NEW.planned_entry_local_time,'+'||NEW.planned_duration_minutes||' minutes')<=r.window_ends_local)
      OR (r.delivery_topology IN ('FIXED_COHORT','OVERLAPPING_COHORT') AND NEW.planned_entry_local_time IS NULL AND NEW.planned_duration_minutes IS NULL))
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_INVALID_PLACEMENT'); END;

CREATE TRIGGER enrollment_initial_continuity_insert BEFORE INSERT ON enrollments
WHEN NEW.predecessor_enrollment_id IS NULL AND EXISTS (SELECT 1 FROM enrollments e WHERE e.seat_continuity_key=NEW.seat_continuity_key)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_CONTINUITY_CONFLICT'); END;

CREATE TRIGGER enrollment_renewal_continuity_insert BEFORE INSERT ON enrollments
WHEN NEW.transition_kind='RENEWAL_CONTINUITY' AND NOT EXISTS (
  SELECT 1 FROM enrollments p
  JOIN subscriptions ps ON ps.id=p.subscription_id
  JOIN subscriptions ns ON ns.id=NEW.subscription_id
  WHERE p.id=NEW.predecessor_enrollment_id AND ns.predecessor_subscription_id=ps.id AND ns.transition_kind='RENEWAL'
    AND ns.student_profile_id=ps.student_profile_id AND ns.path_program_id=ps.path_program_id
    AND NEW.running_class_id=p.running_class_id AND NEW.seat_continuity_key=p.seat_continuity_key
    AND NEW.planned_entry_local_time IS p.planned_entry_local_time AND NEW.planned_duration_minutes IS p.planned_duration_minutes
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_CONTINUITY_CONFLICT'); END;

CREATE TRIGGER enrollment_transfer_lineage_insert BEFORE INSERT ON enrollments
WHEN NEW.transition_kind='SCHEDULE_TRANSFER' AND NOT EXISTS (
  SELECT 1 FROM enrollments p
  WHERE p.id=NEW.predecessor_enrollment_id AND p.subscription_id=NEW.subscription_id
    AND p.effective_from_local_date<=NEW.effective_from_local_date
    AND p.effective_until_exclusive_local_date=NEW.effective_from_local_date
    AND NEW.seat_continuity_key<>p.seat_continuity_key
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_TRANSFER_CONFLICT'); END;

CREATE TRIGGER enrollment_transition_shape_insert BEFORE INSERT ON enrollments
WHEN NEW.predecessor_enrollment_id IS NOT NULL AND NEW.transition_kind NOT IN ('RENEWAL_CONTINUITY','SCHEDULE_TRANSFER')
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_CONTINUITY_CONFLICT'); END;

CREATE TRIGGER enrollment_commitment_insert AFTER INSERT ON enrollments
WHEN EXISTS (
  SELECT 1 FROM (
    SELECT effective_from_local_date d FROM enrollments WHERE subscription_id=NEW.subscription_id
    UNION SELECT NEW.effective_from_local_date
  ) points
  JOIN subscriptions s ON s.id=NEW.subscription_id
  WHERE (SELECT count(*) FROM enrollments e WHERE e.subscription_id=NEW.subscription_id AND e.effective_from_local_date<=points.d AND (e.effective_until_exclusive_local_date IS NULL OR points.d<e.effective_until_exclusive_local_date))>s.weekly_session_commitment
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_COMMITMENT_EXCEEDED'); END;

CREATE TRIGGER enrollment_running_class_capacity_insert AFTER INSERT ON enrollments
WHEN EXISTS (
  SELECT 1 FROM
    (SELECT effective_from_local_date d FROM enrollment_recurring_demands WHERE running_class_id=NEW.running_class_id UNION SELECT NEW.effective_from_local_date) dates,
    (SELECT interval_starts_local t FROM enrollment_recurring_demands WHERE running_class_id=NEW.running_class_id) times
  JOIN running_classes r ON r.id=NEW.running_class_id
  WHERE r.hard_concurrent_capacity IS NOT NULL AND
    (SELECT count(DISTINCT v.seat_continuity_key) FROM enrollment_recurring_demands v
     WHERE v.running_class_id=NEW.running_class_id AND v.effective_from_local_date<=dates.d AND (v.effective_until_exclusive_local_date IS NULL OR dates.d<v.effective_until_exclusive_local_date)
       AND v.interval_starts_local<=times.t AND times.t<v.interval_ends_local)>r.hard_concurrent_capacity
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_HARD_CAPACITY_BLOCKED'); END;

CREATE TRIGGER enrollment_learning_space_capacity_insert AFTER INSERT ON enrollments
WHEN EXISTS (
  SELECT 1 FROM
    (SELECT v.effective_from_local_date d FROM enrollment_recurring_demands v JOIN running_classes n ON n.id=NEW.running_class_id WHERE v.learning_space_id=n.learning_space_id AND v.weekday_iso=n.weekday_iso UNION SELECT NEW.effective_from_local_date) dates,
    (SELECT v.interval_starts_local t FROM enrollment_recurring_demands v JOIN running_classes n ON n.id=NEW.running_class_id WHERE v.learning_space_id=n.learning_space_id AND v.weekday_iso=n.weekday_iso) times
  JOIN running_classes n ON n.id=NEW.running_class_id JOIN learning_spaces ls ON ls.id=n.learning_space_id
  WHERE ls.hard_concurrent_capacity IS NOT NULL AND
    (SELECT count(DISTINCT v.seat_continuity_key) FROM enrollment_recurring_demands v
     WHERE v.learning_space_id=n.learning_space_id AND v.weekday_iso=n.weekday_iso
       AND v.effective_from_local_date<=dates.d AND (v.effective_until_exclusive_local_date IS NULL OR dates.d<v.effective_until_exclusive_local_date)
       AND v.interval_starts_local<=times.t AND times.t<v.interval_ends_local)>ls.hard_concurrent_capacity
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_HARD_CAPACITY_BLOCKED'); END;

CREATE TRIGGER enrollment_update_guard BEFORE UPDATE ON enrollments
WHEN NOT (
  NEW.effective_until_exclusive_local_date IS NOT NULL AND (OLD.effective_until_exclusive_local_date IS NULL OR NEW.effective_until_exclusive_local_date<OLD.effective_until_exclusive_local_date)
  AND NEW.subscription_id=OLD.subscription_id AND NEW.running_class_id=OLD.running_class_id
  AND NEW.effective_from_local_date=OLD.effective_from_local_date
  AND NEW.planned_entry_local_time IS OLD.planned_entry_local_time AND NEW.planned_duration_minutes IS OLD.planned_duration_minutes
  AND NEW.predecessor_enrollment_id IS OLD.predecessor_enrollment_id AND NEW.seat_continuity_key=OLD.seat_continuity_key
  AND NEW.transition_kind IS OLD.transition_kind AND NEW.version=OLD.version+1
)
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER enrollment_delete_guard BEFORE DELETE ON enrollments
BEGIN SELECT RAISE(ABORT,'MEMBERSHIP_ENROLLMENT_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER running_class_enrollment_structure_lock BEFORE UPDATE OF center_id,path_program_id,learning_space_id,weekday_iso,window_starts_local,window_ends_local,delivery_topology ON running_classes
WHEN EXISTS (SELECT 1 FROM enrollments e WHERE e.running_class_id=OLD.id) AND (
  NEW.center_id<>OLD.center_id OR NEW.path_program_id<>OLD.path_program_id OR NEW.learning_space_id<>OLD.learning_space_id OR NEW.weekday_iso<>OLD.weekday_iso OR NEW.window_starts_local<>OLD.window_starts_local OR NEW.window_ends_local<>OLD.window_ends_local OR NEW.delivery_topology<>OLD.delivery_topology
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_RUNNING_CLASS_STRUCTURE_LOCKED'); END;

CREATE TRIGGER running_class_enrollment_status_guard BEFORE UPDATE OF status ON running_classes
WHEN NEW.status IN ('INACTIVE','ARCHIVED') AND OLD.status='ACTIVE' AND EXISTS (
  SELECT 1 FROM enrollments e WHERE e.running_class_id=OLD.id AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date('now'))
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_CAPACITY_CHANGE_CONFLICT'); END;

CREATE TRIGGER running_class_hard_capacity_guard BEFORE UPDATE OF hard_concurrent_capacity ON running_classes
WHEN NEW.hard_concurrent_capacity IS NOT NULL AND (OLD.hard_concurrent_capacity IS NULL OR NEW.hard_concurrent_capacity<OLD.hard_concurrent_capacity) AND EXISTS (
  SELECT 1 FROM
    (SELECT date('now') d UNION SELECT effective_from_local_date FROM enrollment_recurring_demands WHERE running_class_id=OLD.id AND effective_from_local_date>=date('now')) dates,
    (SELECT interval_starts_local t FROM enrollment_recurring_demands WHERE running_class_id=OLD.id AND (effective_until_exclusive_local_date IS NULL OR effective_until_exclusive_local_date>date('now'))) times
  WHERE (SELECT count(DISTINCT v.seat_continuity_key) FROM enrollment_recurring_demands v WHERE v.running_class_id=OLD.id
    AND v.effective_from_local_date<=dates.d AND (v.effective_until_exclusive_local_date IS NULL OR dates.d<v.effective_until_exclusive_local_date)
    AND v.interval_starts_local<=times.t AND times.t<v.interval_ends_local)>NEW.hard_concurrent_capacity
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_CAPACITY_CHANGE_CONFLICT'); END;

CREATE TRIGGER learning_space_hard_capacity_guard BEFORE UPDATE OF hard_concurrent_capacity ON learning_spaces
WHEN NEW.hard_concurrent_capacity IS NOT NULL AND (OLD.hard_concurrent_capacity IS NULL OR NEW.hard_concurrent_capacity<OLD.hard_concurrent_capacity) AND EXISTS (
  SELECT 1 FROM
    (SELECT date('now') d UNION SELECT effective_from_local_date FROM enrollment_recurring_demands WHERE learning_space_id=OLD.id AND effective_from_local_date>=date('now')) dates,
    (SELECT interval_starts_local t,weekday_iso w FROM enrollment_recurring_demands WHERE learning_space_id=OLD.id AND (effective_until_exclusive_local_date IS NULL OR effective_until_exclusive_local_date>date('now'))) points
  WHERE (SELECT count(DISTINCT v.seat_continuity_key) FROM enrollment_recurring_demands v WHERE v.learning_space_id=OLD.id AND v.weekday_iso=points.w
    AND v.effective_from_local_date<=dates.d AND (v.effective_until_exclusive_local_date IS NULL OR dates.d<v.effective_until_exclusive_local_date)
    AND v.interval_starts_local<=points.t AND points.t<v.interval_ends_local)>NEW.hard_concurrent_capacity
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_CAPACITY_CHANGE_CONFLICT'); END;

CREATE TRIGGER running_class_enrollment_delete_guard BEFORE DELETE ON running_classes
WHEN EXISTS (SELECT 1 FROM enrollments e WHERE e.running_class_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'DELIVERY_RUNNING_CLASS_STRUCTURE_LOCKED'); END;
