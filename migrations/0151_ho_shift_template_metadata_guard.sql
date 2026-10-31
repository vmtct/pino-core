-- PAP-1235: permit HO-owned Shift Template metadata edit with guarded history.
-- Replaces only the original 0013 status-only trigger; never mutate applied migrations.
-- Shift identity, Center, creation provenance and delete remain immutable.
-- Time windows already referenced by ANY assignment (including cancelled)
-- or availability history must not change. Label/code may be corrected via
-- source-owned HO CAS + idempotent audit, not direct BO mutation.
PRAGMA foreign_keys = ON;

DROP TRIGGER workforce_shift_template_status_only;

CREATE TRIGGER workforce_shift_template_status_only
BEFORE UPDATE ON workforce_shift_templates
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_IMMUTABLE')
  WHERE NEW.id <> OLD.id
     OR NEW.center_id <> OLD.center_id
     OR NEW.created_at <> OLD.created_at;

  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_REFERENCED')
  WHERE (NEW.start_local_time <> OLD.start_local_time
     OR NEW.end_local_time <> OLD.end_local_time)
    AND (
      EXISTS (
        SELECT 1 FROM workforce_shift_assignments a
        WHERE a.shift_template_id = OLD.id
      )
      OR EXISTS (
        SELECT 1 FROM workforce_availability_items ai
        WHERE ai.shift_template_id = OLD.id
      )
    );
END;
