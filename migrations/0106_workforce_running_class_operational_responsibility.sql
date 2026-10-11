-- Additive RunningClass operational responsibility authority.
-- Legacy workforce_shift_role_assignments remains canonical for FRONT_DESK/CENTER
-- and historical TEACHER/SESSION rows.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_running_class_responsibilities (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  shift_assignment_id TEXT NOT NULL REFERENCES workforce_shift_assignments(id) ON DELETE RESTRICT,
  role_type TEXT NOT NULL CHECK (role_type IN ('TEACHER','TEACHING_ASSISTANT')),
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','CANCELLED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  assigned_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  assigned_at TEXT NOT NULL,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancelled_at TEXT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 240),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (status='ACTIVE' AND cancelled_by_user_id IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL)
    OR
    (status='CANCELLED' AND cancelled_by_user_id IS NOT NULL AND cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL)
  )
);

CREATE UNIQUE INDEX idx_workforce_running_class_responsibility_active_unique
  ON workforce_running_class_responsibilities(shift_assignment_id,role_type,running_class_id)
  WHERE status='ACTIVE';
CREATE INDEX idx_workforce_running_class_responsibility_assignment
  ON workforce_running_class_responsibilities(shift_assignment_id,status);
CREATE INDEX idx_workforce_running_class_responsibility_class
  ON workforce_running_class_responsibilities(running_class_id,status);

CREATE TRIGGER workforce_running_class_responsibility_context_insert
BEFORE INSERT ON workforce_running_class_responsibilities
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_PARENT_INACTIVE')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    WHERE a.id=NEW.shift_assignment_id AND a.status='ACTIVE'
  );

  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_TEACHER_CONFLICT')
  WHERE NEW.role_type='TEACHER' AND EXISTS (
    SELECT 1
    FROM workforce_running_class_responsibilities existing
    JOIN workforce_shift_assignments existing_assignment ON existing_assignment.id=existing.shift_assignment_id
    JOIN workforce_shift_assignments incoming_assignment ON incoming_assignment.id=NEW.shift_assignment_id
    WHERE existing.status='ACTIVE'
      AND existing.role_type='TEACHER'
      AND existing.running_class_id=NEW.running_class_id
      AND existing_assignment.status='ACTIVE'
      AND existing_assignment.center_id=incoming_assignment.center_id
      AND existing_assignment.work_date=incoming_assignment.work_date
  );

  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1
    FROM workforce_shift_assignments a
    JOIN workforce_shift_templates t ON t.id=a.shift_template_id
    JOIN sessions s ON s.running_class_id=NEW.running_class_id
    WHERE a.id=NEW.shift_assignment_id
      AND s.center_id=a.center_id
      AND s.local_date=a.work_date
      AND s.status<>'CANCELLED'
      AND substr(s.scheduled_starts_local,12,5)>=t.start_local_time
      AND substr(s.scheduled_ends_local,12,5)<=t.end_local_time
  );
END;

CREATE TRIGGER workforce_running_class_responsibility_cancel_only
BEFORE UPDATE ON workforce_running_class_responsibilities
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_IMMUTABLE')
  WHERE NEW.id<>OLD.id
     OR NEW.shift_assignment_id<>OLD.shift_assignment_id
     OR NEW.role_type<>OLD.role_type
     OR NEW.running_class_id<>OLD.running_class_id
     OR NEW.assigned_by_user_id<>OLD.assigned_by_user_id
     OR NEW.assigned_at<>OLD.assigned_at
     OR NEW.created_at<>OLD.created_at;

  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_INVALID_TRANSITION')
  WHERE NOT (OLD.status='ACTIVE' AND NEW.status='CANCELLED');
END;

CREATE TRIGGER workforce_running_class_responsibility_no_delete
BEFORE DELETE ON workforce_running_class_responsibilities
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_DELETE_FORBIDDEN');
END;
