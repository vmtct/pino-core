-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE toppi_delivery_slots (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  weekday_iso INTEGER NOT NULL CHECK (weekday_iso BETWEEN 1 AND 7),
  starts_local TEXT NOT NULL CHECK (starts_local GLOB '[0-2][0-9]:[0-5][0-9]' AND substr(starts_local,1,2)<='23'),
  ends_local TEXT NOT NULL CHECK (ends_local GLOB '[0-2][0-9]:[0-5][0-9]' AND substr(ends_local,1,2)<='23' AND starts_local < ends_local),
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 100),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE INDEX idx_toppi_delivery_slots_center_status
  ON toppi_delivery_slots(center_id,status,weekday_iso,starts_local,id);

CREATE TABLE toppi_enrollments (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  program_code TEXT NOT NULL CHECK (program_code IN ('CONFIDENT_COMMUNICATION','LANGUAGE_FOUNDATION')),
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 10),
  lifecycle TEXT NOT NULL CHECK (lifecycle IN ('DRAFT','ACTIVE','COMPLETED','CANCELLED')),
  predecessor_enrollment_id TEXT UNIQUE REFERENCES toppi_enrollments(id) ON DELETE RESTRICT,
  transition_kind TEXT CHECK (transition_kind IS NULL OR transition_kind='RENEWAL'),
  eligibility_checked_at TEXT NOT NULL,
  service_starts_on_local_date TEXT CHECK (service_starts_on_local_date IS NULL OR (service_starts_on_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(service_starts_on_local_date)=service_starts_on_local_date)),
  activated_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 500),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  CHECK (predecessor_enrollment_id IS NULL OR predecessor_enrollment_id<>id),
  CHECK ((predecessor_enrollment_id IS NULL AND transition_kind IS NULL) OR (predecessor_enrollment_id IS NOT NULL AND transition_kind='RENEWAL')),
  CHECK (
    (lifecycle='DRAFT' AND activated_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL)
    OR (lifecycle='ACTIVE' AND service_starts_on_local_date IS NOT NULL AND activated_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL)
    OR (lifecycle='COMPLETED' AND activated_at IS NOT NULL AND completed_at IS NOT NULL AND cancelled_at IS NULL)
    OR (lifecycle='CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND cancellation_reason IS NOT NULL AND completed_at IS NULL)
  )
);

CREATE UNIQUE INDEX idx_toppi_enrollment_open_level_cycle
  ON toppi_enrollments(student_profile_id,program_code,level)
  WHERE lifecycle IN ('DRAFT','ACTIVE');

CREATE UNIQUE INDEX idx_toppi_enrollment_one_active_program
  ON toppi_enrollments(student_profile_id,program_code)
  WHERE lifecycle='ACTIVE';

CREATE INDEX idx_toppi_enrollments_center_lifecycle
  ON toppi_enrollments(center_id,lifecycle,program_code,level,created_at,id);

CREATE INDEX idx_toppi_enrollments_student_program
  ON toppi_enrollments(student_profile_id,program_code,created_at,id);

CREATE TABLE toppi_level_packages (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  enrollment_id TEXT NOT NULL UNIQUE REFERENCES toppi_enrollments(id) ON DELETE RESTRICT,
  standard_units INTEGER NOT NULL CHECK (standard_units=12),
  weekly_commitment INTEGER NOT NULL CHECK (weekly_commitment=1),
  status TEXT NOT NULL CHECK (status IN ('DRAFT','ACTIVE','COMPLETED','CANCELLED','SUPERSEDED')),
  predecessor_package_id TEXT UNIQUE REFERENCES toppi_level_packages(id) ON DELETE RESTRICT,
  commercial_reference TEXT CHECK (commercial_reference IS NULL OR length(trim(commercial_reference)) BETWEEN 1 AND 200),
  activated_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  superseded_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  CHECK (predecessor_package_id IS NULL OR predecessor_package_id<>id),
  CHECK (
    (status='DRAFT' AND activated_at IS NULL AND completed_at IS NULL AND cancelled_at IS NULL AND superseded_at IS NULL)
    OR (status='ACTIVE' AND activated_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL AND superseded_at IS NULL)
    OR (status='COMPLETED' AND activated_at IS NOT NULL AND completed_at IS NOT NULL AND cancelled_at IS NULL AND superseded_at IS NULL)
    OR (status='CANCELLED' AND cancelled_at IS NOT NULL AND completed_at IS NULL AND superseded_at IS NULL)
    OR (status='SUPERSEDED' AND activated_at IS NOT NULL AND superseded_at IS NOT NULL AND completed_at IS NULL AND cancelled_at IS NULL)
  )
);

CREATE INDEX idx_toppi_level_packages_status
  ON toppi_level_packages(status,created_at,id);

CREATE TABLE toppi_enrollment_placements (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  enrollment_id TEXT NOT NULL REFERENCES toppi_enrollments(id) ON DELETE RESTRICT,
  delivery_slot_id TEXT NOT NULL REFERENCES toppi_delivery_slots(id) ON DELETE RESTRICT,
  effective_from_local_date TEXT NOT NULL CHECK (effective_from_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(effective_from_local_date)=effective_from_local_date),
  effective_until_exclusive_local_date TEXT CHECK (effective_until_exclusive_local_date IS NULL OR (date(effective_until_exclusive_local_date)=effective_until_exclusive_local_date AND effective_from_local_date<effective_until_exclusive_local_date)),
  predecessor_placement_id TEXT UNIQUE REFERENCES toppi_enrollment_placements(id) ON DELETE RESTRICT,
  transition_kind TEXT NOT NULL CHECK (transition_kind IN ('INITIAL','TRANSFER')),
  ended_at TEXT,
  ended_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  end_reason TEXT CHECK (end_reason IS NULL OR length(trim(end_reason)) BETWEEN 1 AND 500),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  CHECK ((predecessor_placement_id IS NULL AND transition_kind='INITIAL') OR (predecessor_placement_id IS NOT NULL AND transition_kind='TRANSFER')),
  CHECK ((effective_until_exclusive_local_date IS NULL AND ended_at IS NULL AND ended_by_user_id IS NULL AND end_reason IS NULL) OR (effective_until_exclusive_local_date IS NOT NULL AND ended_at IS NOT NULL AND ended_by_user_id IS NOT NULL AND end_reason IS NOT NULL))
);

CREATE INDEX idx_toppi_placements_enrollment_effective
  ON toppi_enrollment_placements(enrollment_id,effective_from_local_date,effective_until_exclusive_local_date);

CREATE INDEX idx_toppi_placements_slot_effective
  ON toppi_enrollment_placements(delivery_slot_id,effective_from_local_date,effective_until_exclusive_local_date);

CREATE TABLE toppi_service_unit_movements (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  level_package_id TEXT NOT NULL REFERENCES toppi_level_packages(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('PURCHASED','CONSUME','GRANT','CORRECTION')),
  quantity_delta INTEGER NOT NULL CHECK (quantity_delta<>0),
  source_type TEXT NOT NULL CHECK (length(trim(source_type)) BETWEEN 1 AND 64),
  source_id TEXT NOT NULL CHECK (length(trim(source_id)) BETWEEN 1 AND 200),
  reason_code TEXT CHECK (reason_code IS NULL OR length(trim(reason_code)) BETWEEN 1 AND 64),
  reason_detail TEXT CHECK (reason_detail IS NULL OR length(trim(reason_detail)) BETWEEN 1 AND 500),
  actor_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK ((movement_type='PURCHASED' AND quantity_delta=12) OR (movement_type='CONSUME' AND quantity_delta=-1) OR movement_type IN ('GRANT','CORRECTION')),
  CHECK (movement_type IN ('PURCHASED','CONSUME') OR reason_code IS NOT NULL)
);

CREATE UNIQUE INDEX idx_toppi_unit_movement_source
  ON toppi_service_unit_movements(level_package_id,movement_type,source_type,source_id);

CREATE UNIQUE INDEX idx_toppi_unit_one_purchase
  ON toppi_service_unit_movements(level_package_id)
  WHERE movement_type='PURCHASED';

CREATE INDEX idx_toppi_unit_ledger
  ON toppi_service_unit_movements(level_package_id,created_at,id);

CREATE TRIGGER toppi_slot_active_center_insert
BEFORE INSERT ON toppi_delivery_slots
WHEN NOT EXISTS (SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
BEGIN SELECT RAISE(ABORT,'TOPPI_CENTER_INVALID'); END;

CREATE TRIGGER toppi_slot_delete_guard BEFORE DELETE ON toppi_delivery_slots
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_slot_structure_guard
BEFORE UPDATE OF center_id,weekday_iso,starts_local,ends_local ON toppi_delivery_slots
WHEN EXISTS (SELECT 1 FROM toppi_enrollment_placements p WHERE p.delivery_slot_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'TOPPI_SLOT_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_slot_capacity_update_guard
BEFORE UPDATE OF capacity ON toppi_delivery_slots
WHEN NEW.capacity < OLD.capacity AND EXISTS (
  SELECT 1 FROM (
    SELECT date('now') d
    UNION SELECT effective_from_local_date FROM toppi_enrollment_placements WHERE delivery_slot_id=OLD.id
  ) points
  WHERE (SELECT count(*) FROM toppi_enrollment_placements p
         WHERE p.delivery_slot_id=OLD.id AND p.effective_from_local_date<=points.d
           AND (p.effective_until_exclusive_local_date IS NULL OR points.d<p.effective_until_exclusive_local_date)) > NEW.capacity
)
BEGIN SELECT RAISE(ABORT,'TOPPI_SLOT_CAPACITY_BLOCKED'); END;

CREATE TRIGGER toppi_enrollment_initial_state_insert
BEFORE INSERT ON toppi_enrollments WHEN NEW.lifecycle<>'DRAFT'
BEGIN SELECT RAISE(ABORT,'TOPPI_PACKAGE_TRANSITION_INVALID'); END;

CREATE TRIGGER toppi_enrollment_eligibility_insert
BEFORE INSERT ON toppi_enrollments
WHEN NOT EXISTS (
  SELECT 1 FROM student_profiles s
  WHERE s.id=NEW.student_profile_id AND s.status='ACTIVE'
    AND EXISTS (
      SELECT 1 FROM guardian_relationships g
      WHERE g.student_id=s.id AND g.status='ACTIVE' AND g.effective_from<=NEW.eligibility_checked_at
        AND (g.effective_until_exclusive IS NULL OR NEW.eligibility_checked_at<g.effective_until_exclusive)
    )
)
BEGIN SELECT RAISE(ABORT,'TOPPI_STUDENT_INELIGIBLE'); END;

CREATE TRIGGER toppi_enrollment_active_center_insert
BEFORE INSERT ON toppi_enrollments
WHEN NOT EXISTS (SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
BEGIN SELECT RAISE(ABORT,'TOPPI_CENTER_INVALID'); END;

CREATE TRIGGER toppi_enrollment_root_cycle_insert
BEFORE INSERT ON toppi_enrollments
WHEN NEW.predecessor_enrollment_id IS NULL AND EXISTS (
  SELECT 1 FROM toppi_enrollments existing
  WHERE existing.student_profile_id=NEW.student_profile_id AND existing.program_code=NEW.program_code
    AND existing.lifecycle<>'CANCELLED'
)
BEGIN SELECT RAISE(ABORT,'TOPPI_ACTIVE_CYCLE_EXISTS'); END;

CREATE TRIGGER toppi_enrollment_successor_insert
BEFORE INSERT ON toppi_enrollments
WHEN NEW.predecessor_enrollment_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM toppi_enrollments p
  WHERE p.id=NEW.predecessor_enrollment_id AND p.student_profile_id=NEW.student_profile_id
    AND p.center_id=NEW.center_id AND p.program_code=NEW.program_code AND p.level<10
    AND NEW.level=p.level+1 AND p.lifecycle IN ('ACTIVE','COMPLETED')
)
BEGIN SELECT RAISE(ABORT,'TOPPI_SUCCESSOR_INVALID'); END;

CREATE TRIGGER toppi_enrollment_activate_guard
BEFORE UPDATE OF lifecycle ON toppi_enrollments
WHEN OLD.lifecycle='DRAFT' AND NEW.lifecycle='ACTIVE' AND OLD.predecessor_enrollment_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM toppi_level_packages p
    WHERE p.enrollment_id=OLD.id AND p.status='DRAFT' AND p.standard_units=12 AND p.weekly_commitment=1
      AND (SELECT COALESCE(sum(m.quantity_delta),0) FROM toppi_service_unit_movements m WHERE m.level_package_id=p.id)=12
  )
BEGIN SELECT RAISE(ABORT,'TOPPI_PACKAGE_TRANSITION_INVALID'); END;

CREATE TRIGGER toppi_enrollment_successor_activation_deferred
BEFORE UPDATE OF lifecycle ON toppi_enrollments
WHEN OLD.lifecycle='DRAFT' AND NEW.lifecycle='ACTIVE' AND OLD.predecessor_enrollment_id IS NOT NULL
BEGIN SELECT RAISE(ABORT,'TOPPI_MANDATORY_BREAK_REQUIRED'); END;

CREATE TRIGGER toppi_enrollment_lifecycle_guard
BEFORE UPDATE OF lifecycle ON toppi_enrollments
WHEN NOT ((OLD.lifecycle='DRAFT' AND NEW.lifecycle IN ('ACTIVE','CANCELLED')) OR (OLD.lifecycle='ACTIVE' AND NEW.lifecycle IN ('COMPLETED','CANCELLED')))
BEGIN SELECT RAISE(ABORT,'TOPPI_PACKAGE_TRANSITION_INVALID'); END;

CREATE TRIGGER toppi_enrollment_identity_guard
BEFORE UPDATE OF student_profile_id,center_id,program_code,level,predecessor_enrollment_id,transition_kind,eligibility_checked_at ON toppi_enrollments
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_enrollment_delete_guard BEFORE DELETE ON toppi_enrollments
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_package_shape_insert
BEFORE INSERT ON toppi_level_packages
WHEN NEW.status<>'DRAFT' OR NOT EXISTS (
  SELECT 1 FROM toppi_enrollments e
  WHERE e.id=NEW.enrollment_id AND e.lifecycle='DRAFT'
    AND ((e.predecessor_enrollment_id IS NULL AND NEW.predecessor_package_id IS NULL)
      OR (e.predecessor_enrollment_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM toppi_level_packages p
        WHERE p.id=NEW.predecessor_package_id AND p.enrollment_id=e.predecessor_enrollment_id
      )))
)
BEGIN SELECT RAISE(ABORT,'TOPPI_PACKAGE_TRANSITION_INVALID'); END;

CREATE TRIGGER toppi_package_lifecycle_guard
BEFORE UPDATE OF status ON toppi_level_packages
WHEN NOT ((OLD.status='DRAFT' AND NEW.status IN ('ACTIVE','CANCELLED')) OR (OLD.status='ACTIVE' AND NEW.status IN ('COMPLETED','CANCELLED','SUPERSEDED')))
BEGIN SELECT RAISE(ABORT,'TOPPI_PACKAGE_TRANSITION_INVALID'); END;

CREATE TRIGGER toppi_package_activate_guard
BEFORE UPDATE OF status ON toppi_level_packages
WHEN OLD.status='DRAFT' AND NEW.status='ACTIVE' AND (
  NOT EXISTS (SELECT 1 FROM toppi_enrollments e WHERE e.id=OLD.enrollment_id AND e.lifecycle='ACTIVE')
  OR (SELECT COALESCE(sum(quantity_delta),0) FROM toppi_service_unit_movements WHERE level_package_id=OLD.id)<>12
)
BEGIN SELECT RAISE(ABORT,'TOPPI_PACKAGE_TRANSITION_INVALID'); END;

CREATE TRIGGER toppi_package_identity_guard
BEFORE UPDATE OF enrollment_id,standard_units,weekly_commitment,predecessor_package_id,commercial_reference ON toppi_level_packages
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_package_delete_guard BEFORE DELETE ON toppi_level_packages
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_placement_shape_insert
BEFORE INSERT ON toppi_enrollment_placements
WHEN NOT EXISTS (
  SELECT 1 FROM toppi_enrollments e JOIN toppi_delivery_slots s ON s.id=NEW.delivery_slot_id
  WHERE e.id=NEW.enrollment_id AND e.center_id=s.center_id AND e.lifecycle IN ('DRAFT','ACTIVE') AND s.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'TOPPI_PLACEMENT_INTERVAL_INVALID'); END;

CREATE TRIGGER toppi_placement_overlap_insert
BEFORE INSERT ON toppi_enrollment_placements
WHEN EXISTS (
  SELECT 1 FROM toppi_enrollment_placements p
  WHERE p.enrollment_id=NEW.enrollment_id
    AND NEW.effective_from_local_date<COALESCE(p.effective_until_exclusive_local_date,'9999-12-31')
    AND p.effective_from_local_date<COALESCE(NEW.effective_until_exclusive_local_date,'9999-12-31')
)
BEGIN SELECT RAISE(ABORT,'TOPPI_PLACEMENT_INTERVAL_INVALID'); END;

CREATE TRIGGER toppi_placement_lineage_insert
BEFORE INSERT ON toppi_enrollment_placements
WHEN NEW.transition_kind='TRANSFER' AND NOT EXISTS (
  SELECT 1 FROM toppi_enrollment_placements p
  WHERE p.id=NEW.predecessor_placement_id AND p.enrollment_id=NEW.enrollment_id
    AND p.delivery_slot_id<>NEW.delivery_slot_id
    AND p.effective_until_exclusive_local_date=NEW.effective_from_local_date
)
BEGIN SELECT RAISE(ABORT,'TOPPI_PLACEMENT_INTERVAL_INVALID'); END;

CREATE TRIGGER toppi_placement_capacity_insert
AFTER INSERT ON toppi_enrollment_placements
WHEN EXISTS (
  SELECT 1 FROM (
    SELECT NEW.effective_from_local_date d
    UNION SELECT p.effective_from_local_date FROM toppi_enrollment_placements p
      WHERE p.delivery_slot_id=NEW.delivery_slot_id
  ) points
  WHERE NEW.effective_from_local_date<=points.d
    AND (NEW.effective_until_exclusive_local_date IS NULL OR points.d<NEW.effective_until_exclusive_local_date)
    AND (SELECT count(*) FROM toppi_enrollment_placements p
         WHERE p.delivery_slot_id=NEW.delivery_slot_id AND p.effective_from_local_date<=points.d
           AND (p.effective_until_exclusive_local_date IS NULL OR points.d<p.effective_until_exclusive_local_date))
        > (SELECT capacity FROM toppi_delivery_slots WHERE id=NEW.delivery_slot_id)
)
BEGIN SELECT RAISE(ABORT,'TOPPI_SLOT_CAPACITY_BLOCKED'); END;

CREATE TRIGGER toppi_placement_update_guard
BEFORE UPDATE ON toppi_enrollment_placements
WHEN NOT (
  OLD.effective_until_exclusive_local_date IS NULL AND NEW.effective_until_exclusive_local_date IS NOT NULL
  AND NEW.enrollment_id=OLD.enrollment_id AND NEW.delivery_slot_id=OLD.delivery_slot_id
  AND NEW.effective_from_local_date=OLD.effective_from_local_date
  AND NEW.predecessor_placement_id IS OLD.predecessor_placement_id AND NEW.transition_kind=OLD.transition_kind
  AND NEW.ended_at IS NOT NULL AND NEW.ended_by_user_id IS NOT NULL AND NEW.end_reason IS NOT NULL
  AND NEW.revision=OLD.revision+1
)
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_placement_delete_guard BEFORE DELETE ON toppi_enrollment_placements
BEGIN SELECT RAISE(ABORT,'TOPPI_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_unit_purchase_guard
BEFORE INSERT ON toppi_service_unit_movements
WHEN NEW.movement_type='PURCHASED' AND NOT EXISTS (
  SELECT 1 FROM toppi_level_packages p
  WHERE p.id=NEW.level_package_id AND p.status='DRAFT'
    AND NEW.source_type='LEVEL_PACKAGE' AND NEW.source_id=p.id AND NEW.quantity_delta=p.standard_units
)
BEGIN SELECT RAISE(ABORT,'TOPPI_PACKAGE_TRANSITION_INVALID'); END;

CREATE TRIGGER toppi_unit_movement_update_guard BEFORE UPDATE ON toppi_service_unit_movements
BEGIN SELECT RAISE(ABORT,'TOPPI_SERVICE_UNIT_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER toppi_unit_movement_delete_guard BEFORE DELETE ON toppi_service_unit_movements
BEGIN SELECT RAISE(ABORT,'TOPPI_SERVICE_UNIT_HISTORY_IMMUTABLE'); END;
