-- WFM-EXC: governed unscheduled check-in request -> canonical shift assignment.

ALTER TABLE workforce_shift_assignments ADD COLUMN source_kind TEXT
  CHECK (source_kind IS NULL OR source_kind = 'UNSCHEDULED_CHECKIN_EXCEPTION');
ALTER TABLE workforce_shift_assignments ADD COLUMN source_id TEXT;

CREATE UNIQUE INDEX idx_workforce_shift_assignments_exception_source
  ON workforce_shift_assignments(source_id)
  WHERE source_kind = 'UNSCHEDULED_CHECKIN_EXCEPTION';

CREATE TRIGGER workforce_shift_assignment_source_pair_insert
BEFORE INSERT ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_SOURCE_INVALID')
  WHERE (NEW.source_kind IS NULL) <> (NEW.source_id IS NULL);
END;

CREATE TRIGGER workforce_shift_assignment_source_immutable
BEFORE UPDATE OF source_kind, source_id ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_SOURCE_IMMUTABLE')
  WHERE NEW.source_kind IS NOT OLD.source_kind OR NEW.source_id IS NOT OLD.source_id;
END;

CREATE TABLE workforce_unscheduled_checkin_requests (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  status TEXT NOT NULL CHECK (status IN ('REQUESTED','APPROVED','DECLINED','CANCELLED')),
  requested_at TEXT NOT NULL,
  requested_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  approved_at TEXT,
  approved_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  declined_at TEXT,
  declined_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  decline_reason TEXT CHECK (decline_reason IS NULL OR length(trim(decline_reason)) BETWEEN 1 AND 500),
  generated_assignment_id TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  last_mutation_id TEXT NOT NULL CHECK (length(last_mutation_id)=36 AND lower(last_mutation_id)=last_mutation_id AND substr(last_mutation_id,15,1)='7'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (status='REQUESTED' AND approved_at IS NULL AND approved_by_user_id IS NULL AND declined_at IS NULL AND declined_by_user_id IS NULL AND generated_assignment_id IS NULL)
    OR (status='APPROVED' AND approved_at IS NOT NULL AND approved_by_user_id IS NOT NULL AND declined_at IS NULL AND declined_by_user_id IS NULL AND generated_assignment_id IS NOT NULL)
    OR (status='DECLINED' AND approved_at IS NULL AND approved_by_user_id IS NULL AND declined_at IS NOT NULL AND declined_by_user_id IS NOT NULL AND generated_assignment_id IS NULL)
    OR (status='CANCELLED' AND approved_at IS NULL AND approved_by_user_id IS NULL AND generated_assignment_id IS NULL)
  )
);

CREATE UNIQUE INDEX idx_workforce_unscheduled_checkin_requested
  ON workforce_unscheduled_checkin_requests(staff_member_id,center_id,work_date)
  WHERE status='REQUESTED';
CREATE INDEX idx_workforce_unscheduled_checkin_center_date
  ON workforce_unscheduled_checkin_requests(center_id,work_date,status,requested_at);
CREATE INDEX idx_workforce_unscheduled_checkin_staff_date
  ON workforce_unscheduled_checkin_requests(staff_member_id,center_id,work_date,requested_at);

CREATE TRIGGER workforce_unscheduled_checkin_insert_guard
BEFORE INSERT ON workforce_unscheduled_checkin_requests
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_UNSCHEDULED_ELIGIBLE_ASSIGNMENT_EXISTS')
  WHERE EXISTS (
    SELECT 1 FROM workforce_shift_assignments
    WHERE staff_member_id=NEW.staff_member_id AND center_id=NEW.center_id
      AND work_date=NEW.work_date AND status='ACTIVE'
  );
END;

CREATE TRIGGER workforce_unscheduled_checkin_update_guard
BEFORE UPDATE ON workforce_unscheduled_checkin_requests
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_UNSCHEDULED_REQUEST_IMMUTABLE')
  WHERE NEW.id<>OLD.id OR NEW.staff_member_id<>OLD.staff_member_id OR NEW.center_id<>OLD.center_id
     OR NEW.work_date<>OLD.work_date OR NEW.reason<>OLD.reason OR NEW.requested_at<>OLD.requested_at
     OR NEW.requested_by_user_id<>OLD.requested_by_user_id OR NEW.created_at<>OLD.created_at;
  SELECT RAISE(ABORT, 'WORKFORCE_UNSCHEDULED_REQUEST_INVALID_TRANSITION')
  WHERE OLD.status<>'REQUESTED' OR NEW.status NOT IN ('APPROVED','DECLINED','CANCELLED');
END;

CREATE TRIGGER workforce_exception_assignment_context_insert
BEFORE INSERT ON workforce_shift_assignments
WHEN NEW.source_kind='UNSCHEDULED_CHECKIN_EXCEPTION'
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_UNSCHEDULED_REQUEST_STALE')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_unscheduled_checkin_requests r
    WHERE r.id=NEW.source_id AND r.status='APPROVED'
      AND r.generated_assignment_id=NEW.id
      AND r.staff_member_id=NEW.staff_member_id
      AND r.center_id=NEW.center_id
      AND r.work_date=NEW.work_date
  );
  SELECT RAISE(ABORT, 'WORKFORCE_UNSCHEDULED_ELIGIBLE_ASSIGNMENT_EXISTS')
  WHERE EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    WHERE a.staff_member_id=NEW.staff_member_id AND a.center_id=NEW.center_id
      AND a.work_date=NEW.work_date AND a.status='ACTIVE'
  );
END;
