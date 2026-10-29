-- PAP-1111. Preserve the cancellation-only guard; allow exactly one additional mutation:
-- changing note plus updated_at on an ACTIVE assignment, with no other column mutable.
-- The Core command separately enforces BO ACL, planning window, optimistic CAS, replay and audit.
DROP TRIGGER workforce_shift_assignment_cancel_only;
CREATE TRIGGER workforce_shift_assignment_cancel_only
BEFORE UPDATE ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_ASSIGNMENT_IMMUTABLE')
  WHERE NEW.id IS NOT OLD.id
     OR NEW.staff_member_id IS NOT OLD.staff_member_id
     OR NEW.center_id IS NOT OLD.center_id
     OR NEW.work_date IS NOT OLD.work_date
     OR NEW.shift_template_id IS NOT OLD.shift_template_id
     OR NEW.term_week_id IS NOT OLD.term_week_id
     OR NEW.assigned_by_user_id IS NOT OLD.assigned_by_user_id
     OR NEW.assigned_at IS NOT OLD.assigned_at
     OR NEW.replaces_assignment_id IS NOT OLD.replaces_assignment_id
     OR NEW.created_at IS NOT OLD.created_at;
  SELECT RAISE(ABORT,'WORKFORCE_ASSIGNMENT_CANCEL_ONLY')
  WHERE NOT (
    (OLD.status='ACTIVE' AND NEW.status='CANCELLED'
      AND NEW.cancelled_by_user_id IS NOT NULL AND NEW.cancelled_at IS NOT NULL
      AND NEW.cancellation_reason IS NOT NULL AND NEW.cancellation_mutation_id IS NOT NULL
      AND NEW.note IS OLD.note)
    OR
    (OLD.status='ACTIVE' AND NEW.status='ACTIVE'
      AND NEW.note IS NOT OLD.note AND NEW.updated_at IS NOT OLD.updated_at
      AND NEW.id IS OLD.id
      AND NEW.staff_member_id IS OLD.staff_member_id
      AND NEW.center_id IS OLD.center_id
      AND NEW.work_date IS OLD.work_date
      AND NEW.shift_template_id IS OLD.shift_template_id
      AND NEW.term_week_id IS OLD.term_week_id
      AND NEW.status IS OLD.status
      AND NEW.assigned_by_user_id IS OLD.assigned_by_user_id
      AND NEW.assigned_at IS OLD.assigned_at
      AND NEW.cancelled_by_user_id IS OLD.cancelled_by_user_id
      AND NEW.cancelled_at IS OLD.cancelled_at
      AND NEW.cancellation_reason IS OLD.cancellation_reason
      AND NEW.cancellation_mutation_id IS OLD.cancellation_mutation_id
      AND NEW.replaces_assignment_id IS OLD.replaces_assignment_id
      AND NEW.created_at IS OLD.created_at
      AND NEW.source_kind IS OLD.source_kind
      AND NEW.source_id IS OLD.source_id
      AND NEW.time_basis IS OLD.time_basis
      AND NEW.coverage_mode IS OLD.coverage_mode
      AND NEW.effective_start_local IS OLD.effective_start_local
      AND NEW.effective_end_local IS OLD.effective_end_local
      AND NEW.coverage_source_json IS OLD.coverage_source_json
      AND NEW.coverage_decided_by_user_id IS OLD.coverage_decided_by_user_id
      AND NEW.coverage_decided_at IS OLD.coverage_decided_at)
  );
END;
