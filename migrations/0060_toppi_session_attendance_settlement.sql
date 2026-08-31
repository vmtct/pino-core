-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE toppi_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  delivery_slot_id TEXT NOT NULL REFERENCES toppi_delivery_slots(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  local_date TEXT NOT NULL CHECK (local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(local_date)=local_date),
  scheduled_starts_local TEXT NOT NULL CHECK (scheduled_starts_local GLOB '[0-2][0-9]:[0-5][0-9]' AND substr(scheduled_starts_local,1,2)<='23'),
  scheduled_ends_local TEXT NOT NULL CHECK (scheduled_ends_local GLOB '[0-2][0-9]:[0-5][0-9]' AND substr(scheduled_ends_local,1,2)<='23' AND scheduled_starts_local<scheduled_ends_local),
  scheduled_starts_at TEXT NOT NULL,
  scheduled_ends_at TEXT NOT NULL,
  time_zone TEXT NOT NULL CHECK (length(trim(time_zone)) BETWEEN 1 AND 100),
  status TEXT NOT NULL CHECK (status IN ('SCHEDULED','DELIVERED','CANCELLED')),
  materialization_source TEXT NOT NULL CHECK (materialization_source='DELIVERY_SLOT'),
  materialized_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  materialized_at TEXT NOT NULL,
  delivered_at TEXT,
  cancelled_at TEXT,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 500),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(delivery_slot_id, local_date),
  CHECK (
    (status='SCHEDULED' AND delivered_at IS NULL AND cancelled_at IS NULL AND cancelled_by_user_id IS NULL AND cancellation_reason IS NULL)
    OR (status='DELIVERED' AND delivered_at IS NOT NULL AND cancelled_at IS NULL AND cancelled_by_user_id IS NULL AND cancellation_reason IS NULL)
    OR (status='CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND cancellation_reason IS NOT NULL)
  )
);

CREATE INDEX idx_toppi_sessions_center_date
  ON toppi_sessions(center_id,local_date,scheduled_starts_at,id);

CREATE TABLE toppi_attendance_records (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  enrollment_id TEXT NOT NULL REFERENCES toppi_enrollments(id) ON DELETE RESTRICT,
  toppi_session_id TEXT NOT NULL REFERENCES toppi_sessions(id) ON DELETE RESTRICT,
  outcome TEXT NOT NULL CHECK (outcome IN ('PRESENT','ABSENT')),
  recorded_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  recorded_at TEXT NOT NULL,
  corrected_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  corrected_at TEXT,
  correction_reason TEXT CHECK (correction_reason IS NULL OR length(trim(correction_reason)) BETWEEN 1 AND 500),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(enrollment_id, toppi_session_id),
  CHECK (
    (version=1 AND corrected_by_user_id IS NULL AND corrected_at IS NULL AND correction_reason IS NULL)
    OR (version>1 AND corrected_by_user_id IS NOT NULL AND corrected_at IS NOT NULL AND correction_reason IS NOT NULL)
  )
);

CREATE INDEX idx_toppi_attendance_session
  ON toppi_attendance_records(toppi_session_id,enrollment_id,id);

CREATE TABLE toppi_learner_units (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  level_package_id TEXT NOT NULL REFERENCES toppi_level_packages(id) ON DELETE RESTRICT,
  enrollment_id TEXT NOT NULL REFERENCES toppi_enrollments(id) ON DELETE RESTRICT,
  toppi_session_id TEXT NOT NULL REFERENCES toppi_sessions(id) ON DELETE RESTRICT,
  attendance_id TEXT NOT NULL REFERENCES toppi_attendance_records(id) ON DELETE RESTRICT,
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 1 AND 12),
  settled_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(enrollment_id, toppi_session_id),
  UNIQUE(level_package_id, toppi_session_id),
  UNIQUE(level_package_id, ordinal),
  UNIQUE(attendance_id)
);

CREATE INDEX idx_toppi_learner_units_package
  ON toppi_learner_units(level_package_id,ordinal,id);

CREATE TRIGGER toppi_session_insert_closed
BEFORE INSERT ON toppi_sessions
WHEN EXISTS (
  SELECT 1 FROM calendar_exclusions x
  WHERE x.center_id=NEW.center_id AND x.scope_type='HOUSE' AND x.status='ACTIVE'
    AND x.starts_on_local_date<=NEW.local_date AND NEW.local_date<x.ends_before_local_date
)
BEGIN SELECT RAISE(ABORT,'TOPPI_SESSION_CLOSED'); END;

CREATE TRIGGER toppi_session_insert_guard
BEFORE INSERT ON toppi_sessions
WHEN NOT EXISTS (
  SELECT 1 FROM toppi_delivery_slots s JOIN centers c ON c.id=s.center_id
  WHERE s.id=NEW.delivery_slot_id AND s.center_id=NEW.center_id AND s.status='ACTIVE' AND c.status='active'
    AND s.weekday_iso=(CASE CAST(strftime('%w',NEW.local_date) AS INTEGER) WHEN 0 THEN 7 ELSE CAST(strftime('%w',NEW.local_date) AS INTEGER) END)
    AND s.starts_local=NEW.scheduled_starts_local AND s.ends_local=NEW.scheduled_ends_local
)
BEGIN SELECT RAISE(ABORT,'TOPPI_SESSION_INVALID'); END;

CREATE TRIGGER toppi_session_identity_guard
BEFORE UPDATE OF delivery_slot_id,center_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,materialization_source,materialized_by_user_id,materialized_at ON toppi_sessions
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_session_status_guard
BEFORE UPDATE OF status ON toppi_sessions
WHEN NOT (
  OLD.status='SCHEDULED' AND NEW.status IN ('DELIVERED','CANCELLED')
  OR OLD.status='DELIVERED' AND NEW.status='CANCELLED'
)
BEGIN SELECT RAISE(ABORT,'TOPPI_SESSION_INVALID'); END;

CREATE TRIGGER toppi_session_cancel_attendance_guard
BEFORE UPDATE OF status ON toppi_sessions
WHEN NEW.status='CANCELLED' AND EXISTS (
  SELECT 1 FROM toppi_attendance_records a WHERE a.toppi_session_id=OLD.id
)
BEGIN SELECT RAISE(ABORT,'TOPPI_ATTENDANCE_INVALID_STATE'); END;

CREATE TRIGGER toppi_session_delete_guard BEFORE DELETE ON toppi_sessions
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_attendance_closed_guard
BEFORE INSERT ON toppi_attendance_records
WHEN EXISTS (
  SELECT 1 FROM toppi_sessions s JOIN calendar_exclusions x ON x.center_id=s.center_id
  WHERE s.id=NEW.toppi_session_id AND x.scope_type='HOUSE' AND x.status='ACTIVE'
    AND x.starts_on_local_date<=s.local_date AND s.local_date<x.ends_before_local_date
)
BEGIN SELECT RAISE(ABORT,'TOPPI_SESSION_CLOSED'); END;

CREATE TRIGGER toppi_attendance_insert_guard
BEFORE INSERT ON toppi_attendance_records
WHEN NOT EXISTS (
  SELECT 1
  FROM toppi_enrollments e
  JOIN toppi_level_packages p ON p.enrollment_id=e.id
  JOIN toppi_sessions s ON s.id=NEW.toppi_session_id
  WHERE e.id=NEW.enrollment_id
    AND e.lifecycle='ACTIVE' AND p.status='ACTIVE'
    AND e.center_id=s.center_id AND s.status IN ('SCHEDULED','DELIVERED')
    AND s.scheduled_starts_at<=NEW.recorded_at
    AND e.service_starts_on_local_date IS NOT NULL AND e.service_starts_on_local_date<=s.local_date
    AND EXISTS (
      SELECT 1 FROM toppi_enrollment_placements ep
      WHERE ep.enrollment_id=e.id AND ep.delivery_slot_id=s.delivery_slot_id
        AND ep.effective_from_local_date<=s.local_date
        AND (ep.effective_until_exclusive_local_date IS NULL OR s.local_date<ep.effective_until_exclusive_local_date)
    )
)
BEGIN SELECT RAISE(ABORT,'TOPPI_ATTENDANCE_INVALID_STATE'); END;

CREATE TRIGGER toppi_attendance_update_guard
BEFORE UPDATE ON toppi_attendance_records
WHEN NOT (
  NEW.id=OLD.id AND NEW.enrollment_id=OLD.enrollment_id AND NEW.toppi_session_id=OLD.toppi_session_id
  AND NEW.recorded_by_user_id=OLD.recorded_by_user_id AND NEW.recorded_at=OLD.recorded_at
  AND NEW.created_at=OLD.created_at AND NEW.outcome<>OLD.outcome
  AND NEW.outcome IN ('PRESENT','ABSENT') AND NEW.version=OLD.version+1
  AND NEW.corrected_by_user_id IS NOT NULL AND NEW.corrected_at IS NOT NULL
  AND NEW.correction_reason IS NOT NULL AND length(trim(NEW.correction_reason)) BETWEEN 1 AND 500
  AND NEW.updated_at=NEW.corrected_at
)
BEGIN SELECT RAISE(ABORT,'TOPPI_ATTENDANCE_INVALID_STATE'); END;

CREATE TRIGGER toppi_attendance_delete_guard BEFORE DELETE ON toppi_attendance_records
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_learner_unit_exhausted_guard
BEFORE INSERT ON toppi_learner_units
WHEN (SELECT COALESCE(sum(m.quantity_delta),0) FROM toppi_service_unit_movements m WHERE m.level_package_id=NEW.level_package_id)<=0
BEGIN SELECT RAISE(ABORT,'TOPPI_UNIT_EXHAUSTED'); END;

CREATE TRIGGER toppi_learner_unit_insert_guard
BEFORE INSERT ON toppi_learner_units
WHEN NOT EXISTS (
  SELECT 1
  FROM toppi_level_packages p
  JOIN toppi_enrollments e ON e.id=p.enrollment_id
  JOIN toppi_attendance_records a ON a.id=NEW.attendance_id
  WHERE p.id=NEW.level_package_id AND p.enrollment_id=NEW.enrollment_id
    AND p.status='ACTIVE' AND e.lifecycle='ACTIVE'
    AND a.enrollment_id=NEW.enrollment_id AND a.toppi_session_id=NEW.toppi_session_id
    AND NEW.ordinal=(SELECT COALESCE(max(u.ordinal),0)+1 FROM toppi_learner_units u WHERE u.level_package_id=p.id)
    AND (SELECT COALESCE(sum(m.quantity_delta),0) FROM toppi_service_unit_movements m WHERE m.level_package_id=p.id)=13-NEW.ordinal
)
BEGIN SELECT RAISE(ABORT,'TOPPI_UNIT_COMPLETION_INVALID'); END;

CREATE TRIGGER toppi_learner_unit_update_guard BEFORE UPDATE ON toppi_learner_units
BEGIN SELECT RAISE(ABORT,'TOPPI_SERVICE_UNIT_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_learner_unit_delete_guard BEFORE DELETE ON toppi_learner_units
BEGIN SELECT RAISE(ABORT,'TOPPI_SERVICE_UNIT_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_unit_consume_learner_guard
BEFORE INSERT ON toppi_service_unit_movements
WHEN NEW.movement_type='CONSUME' AND (
  NEW.quantity_delta<>-1 OR NEW.source_type<>'TOPPI_LEARNER_UNIT'
  OR NOT EXISTS (
    SELECT 1 FROM toppi_learner_units u
    WHERE u.id=NEW.source_id AND u.level_package_id=NEW.level_package_id
  )
  OR NOT EXISTS (
    SELECT 1 FROM toppi_level_packages p
    WHERE p.id=NEW.level_package_id AND p.status='ACTIVE'
      AND (SELECT COALESCE(sum(m.quantity_delta),0) FROM toppi_service_unit_movements m WHERE m.level_package_id=p.id)>0
  )
)
BEGIN SELECT RAISE(ABORT,'TOPPI_UNIT_COMPLETION_INVALID'); END;

CREATE TRIGGER toppi_unit_twelve_completion_guard
BEFORE INSERT ON toppi_service_unit_movements
WHEN NEW.movement_type='CONSUME' AND NEW.source_type='TOPPI_LEARNER_UNIT'
  AND EXISTS (SELECT 1 FROM toppi_learner_units u WHERE u.id=NEW.source_id AND u.ordinal=12)
  AND (
    (SELECT COALESCE(sum(m.quantity_delta),0) FROM toppi_service_unit_movements m WHERE m.level_package_id=NEW.level_package_id)<>1
    OR (SELECT count(*) FROM toppi_learner_units u WHERE u.level_package_id=NEW.level_package_id)<>12
  )
BEGIN SELECT RAISE(ABORT,'TOPPI_UNIT_COMPLETION_INVALID'); END;

CREATE TRIGGER toppi_unit_twelve_complete
AFTER INSERT ON toppi_service_unit_movements
WHEN NEW.movement_type='CONSUME' AND NEW.source_type='TOPPI_LEARNER_UNIT'
  AND EXISTS (SELECT 1 FROM toppi_learner_units u WHERE u.id=NEW.source_id AND u.ordinal=12)
BEGIN
  UPDATE toppi_level_packages
  SET status='COMPLETED',completed_at=NEW.created_at,updated_at=NEW.created_at,revision=revision+1
  WHERE id=NEW.level_package_id AND status='ACTIVE'
    AND (SELECT COALESCE(sum(m.quantity_delta),0) FROM toppi_service_unit_movements m WHERE m.level_package_id=NEW.level_package_id)=0
    AND (SELECT count(*) FROM toppi_learner_units u WHERE u.level_package_id=NEW.level_package_id)=12;
  UPDATE toppi_enrollments
  SET lifecycle='COMPLETED',completed_at=NEW.created_at,updated_at=NEW.created_at,revision=revision+1
  WHERE id=(SELECT enrollment_id FROM toppi_level_packages WHERE id=NEW.level_package_id)
    AND lifecycle='ACTIVE'
    AND EXISTS (SELECT 1 FROM toppi_level_packages p WHERE p.id=NEW.level_package_id AND p.status='COMPLETED');
END;
