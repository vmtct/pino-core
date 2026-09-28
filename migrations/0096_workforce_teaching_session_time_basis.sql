ALTER TABLE workforce_shift_assignments
ADD COLUMN time_basis TEXT NOT NULL DEFAULT 'SHIFT_TEMPLATE'
CHECK (time_basis IN ('SHIFT_TEMPLATE','TEACHING_SESSIONS'));

CREATE TRIGGER workforce_shift_time_basis_teacher_only
BEFORE UPDATE OF time_basis ON workforce_shift_assignments
WHEN NEW.time_basis='TEACHING_SESSIONS'
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_TEACHING_TIME_BASIS_FRONT_DESK_FORBIDDEN')
  WHERE EXISTS (
    SELECT 1 FROM workforce_shift_role_assignments
    WHERE shift_assignment_id=NEW.id AND status='ACTIVE' AND role_type='FRONT_DESK'
  );
  SELECT RAISE(ABORT,'WORKFORCE_TEACHING_TIME_BASIS_TEACHER_REQUIRED')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_shift_role_assignments
    WHERE shift_assignment_id=NEW.id AND status='ACTIVE' AND role_type='TEACHER'
  );
END;

CREATE TRIGGER workforce_shift_front_desk_requires_template_time
BEFORE INSERT ON workforce_shift_role_assignments
WHEN NEW.role_type='FRONT_DESK'
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_FRONT_DESK_REQUIRES_SHIFT_TEMPLATE_TIME')
  WHERE EXISTS (
    SELECT 1 FROM workforce_shift_assignments
    WHERE id=NEW.shift_assignment_id AND time_basis='TEACHING_SESSIONS'
  );
END;

CREATE TRIGGER workforce_operational_shift_time_basis_guard
BEFORE INSERT ON command_receipts
WHEN NEW.command_scope='workforce.operational_shift.plan'
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_TEACHING_TIME_BASIS_TEACHER_REQUIRED')
  WHERE EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    WHERE a.id=NEW.subject_id
      AND a.time_basis='TEACHING_SESSIONS'
      AND NOT EXISTS (
        SELECT 1 FROM workforce_shift_role_assignments r
        WHERE r.shift_assignment_id=a.id AND r.status='ACTIVE' AND r.role_type='TEACHER'
      )
  );
  SELECT RAISE(ABORT,'WORKFORCE_TEACHING_TIME_BASIS_FRONT_DESK_FORBIDDEN')
  WHERE EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    JOIN workforce_shift_role_assignments r ON r.shift_assignment_id=a.id
    WHERE a.id=NEW.subject_id
      AND a.time_basis='TEACHING_SESSIONS'
      AND r.status='ACTIVE'
      AND r.role_type='FRONT_DESK'
  );
END;

CREATE TRIGGER workforce_teaching_timekeeping_requires_reconciled_sessions
BEFORE INSERT ON workforce_timekeeping_sessions
WHEN NEW.assignment_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    WHERE a.id=NEW.assignment_id AND a.time_basis='TEACHING_SESSIONS'
  )
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_TEACHING_TIMEKEEPING_RECONCILIATION_REQUIRED')
  WHERE NOT EXISTS (
    SELECT 1
    FROM workforce_shift_role_assignments r
    JOIN sessions s ON s.id=r.target_id
    WHERE r.shift_assignment_id=NEW.assignment_id
      AND r.status='ACTIVE'
      AND r.role_type='TEACHER'
      AND r.target_type='SESSION'
      AND s.status='SCHEDULED'
  );
  SELECT RAISE(ABORT,'WORKFORCE_TEACHING_TIMEKEEPING_RECONCILIATION_REQUIRED')
  WHERE EXISTS (
    SELECT 1
    FROM workforce_shift_role_assignments r
    JOIN sessions s ON s.id=r.target_id
    WHERE r.shift_assignment_id=NEW.assignment_id
      AND r.status='ACTIVE'
      AND r.role_type='TEACHER'
      AND r.target_type='SESSION'
      AND s.status='CANCELLED'
  );
END;
