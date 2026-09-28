-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE workforce_shift_role_assignments (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  shift_assignment_id TEXT NOT NULL REFERENCES workforce_shift_assignments(id) ON DELETE RESTRICT,
  role_type TEXT NOT NULL CHECK (role_type IN ('FRONT_DESK','TEACHER')),
  target_type TEXT NOT NULL CHECK (target_type IN ('CENTER','SESSION')),
  target_id TEXT NOT NULL CHECK (length(target_id)=36 AND lower(target_id)=target_id AND substr(target_id,15,1)='7'),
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
  ),
  CHECK (
    (role_type='FRONT_DESK' AND target_type='CENTER')
    OR
    (role_type='TEACHER' AND target_type='SESSION')
  )
);

CREATE UNIQUE INDEX idx_workforce_shift_roles_active_unique
  ON workforce_shift_role_assignments(shift_assignment_id,role_type,target_type,target_id)
  WHERE status='ACTIVE';

CREATE INDEX idx_workforce_shift_roles_assignment
  ON workforce_shift_role_assignments(shift_assignment_id,status);
CREATE INDEX idx_workforce_shift_roles_target
  ON workforce_shift_role_assignments(target_type,target_id,status);

CREATE TRIGGER workforce_shift_role_context_insert
BEFORE INSERT ON workforce_shift_role_assignments
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_ROLE_PARENT_INACTIVE')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    WHERE a.id=NEW.shift_assignment_id AND a.status='ACTIVE'
  );

  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_ROLE_CENTER_MISMATCH')
  WHERE NEW.role_type='FRONT_DESK' AND NEW.target_id<>(
    SELECT center_id FROM workforce_shift_assignments WHERE id=NEW.shift_assignment_id
  );

  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_ROLE_SESSION_INVALID')
  WHERE NEW.role_type='TEACHER' AND NOT EXISTS (
    SELECT 1
    FROM workforce_shift_assignments a
    JOIN workforce_shift_templates t ON t.id=a.shift_template_id
    JOIN sessions s ON s.id=NEW.target_id
    WHERE a.id=NEW.shift_assignment_id
      AND s.center_id=a.center_id
      AND s.local_date=a.work_date
      AND s.status<>'CANCELLED'
      AND substr(s.scheduled_starts_local,12,5)>=t.start_local_time
      AND substr(s.scheduled_ends_local,12,5)<=t.end_local_time
  );
END;

CREATE TRIGGER workforce_shift_role_cancel_only
BEFORE UPDATE ON workforce_shift_role_assignments
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_ROLE_IMMUTABLE')
  WHERE NEW.id<>OLD.id
     OR NEW.shift_assignment_id<>OLD.shift_assignment_id
     OR NEW.role_type<>OLD.role_type
     OR NEW.target_type<>OLD.target_type
     OR NEW.target_id<>OLD.target_id
     OR NEW.assigned_by_user_id<>OLD.assigned_by_user_id
     OR NEW.assigned_at<>OLD.assigned_at
     OR NEW.created_at<>OLD.created_at;

  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_ROLE_INVALID_TRANSITION')
  WHERE NOT (OLD.status='ACTIVE' AND NEW.status='CANCELLED');
END;

CREATE TRIGGER workforce_shift_role_owner_handoff_guard
BEFORE UPDATE OF status ON workforce_shift_role_assignments
WHEN OLD.status='ACTIVE' AND NEW.status='CANCELLED' AND OLD.role_type='TEACHER'
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_ROLE_OWNER_HANDOFF_REQUIRED')
  WHERE EXISTS (
    SELECT 1
    FROM workforce_shift_assignments a
    JOIN session_learning_owners o ON o.session_id=OLD.target_id
    JOIN sessions s ON s.id=OLD.target_id
    WHERE a.id=OLD.shift_assignment_id
      AND o.staff_member_id=a.staff_member_id
      AND s.status<>'CANCELLED'
  );
END;

CREATE TRIGGER workforce_shift_assignment_role_cancel_guard
BEFORE UPDATE OF status ON workforce_shift_assignments
WHEN OLD.status='ACTIVE' AND NEW.status='CANCELLED'
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_ROLE_OWNER_HANDOFF_REQUIRED')
  WHERE EXISTS (
    SELECT 1
    FROM workforce_shift_role_assignments r
    JOIN session_learning_owners o ON o.session_id=r.target_id
    JOIN sessions s ON s.id=r.target_id
    WHERE r.shift_assignment_id=OLD.id
      AND r.status='ACTIVE'
      AND r.role_type='TEACHER'
      AND o.staff_member_id=OLD.staff_member_id
      AND s.status<>'CANCELLED'
  );
END;

CREATE TRIGGER workforce_operational_shift_plan_owner_guard
BEFORE INSERT ON command_receipts
WHEN NEW.command_scope='workforce.operational_shift.plan'
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_OWNER_RECONCILIATION_FAILED')
  WHERE EXISTS (
    SELECT 1
    FROM json_each(COALESCE(json_extract(NEW.result_json,'$.ownerAssertions'),'[]')) assertion
    WHERE NOT EXISTS (
      SELECT 1
      FROM session_learning_owners o
      JOIN command_receipts r
        ON r.command_scope='participation.session_learning_owner.assign'
       AND r.subject_id=o.session_id
       AND r.idempotency_key_hash=json_extract(assertion.value,'$.commandIdempotencyKeyHash')
       AND r.request_fingerprint=json_extract(assertion.value,'$.requestFingerprint')
      WHERE o.session_id=json_extract(assertion.value,'$.sessionId')
        AND o.staff_member_id=json_extract(assertion.value,'$.staffMemberId')
        AND o.version=json_extract(assertion.value,'$.version')
    )
  );
END;

CREATE TRIGGER workforce_shift_role_no_delete
BEFORE DELETE ON workforce_shift_role_assignments
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_ROLE_DELETE_FORBIDDEN');
END;
