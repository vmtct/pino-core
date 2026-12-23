-- PAP-1037 Running Classes. Keep identity immutable, check individual seats atomically.
DROP TRIGGER running_class_enrollment_structure_lock;
CREATE TRIGGER running_class_enrollment_structure_lock
BEFORE UPDATE OF center_id,path_program_id,learning_space_id,weekday_iso,window_starts_local,window_ends_local,delivery_topology ON running_classes
WHEN EXISTS (SELECT 1 FROM enrollments WHERE running_class_id=OLD.id)
BEGIN
  SELECT RAISE(ABORT,'DELIVERY_RUNNING_CLASS_STRUCTURE_LOCKED')
  WHERE NEW.center_id<>OLD.center_id OR NEW.path_program_id<>OLD.path_program_id
     OR NEW.learning_space_id<>OLD.learning_space_id OR NEW.weekday_iso<>OLD.weekday_iso
     OR NEW.delivery_topology<>OLD.delivery_topology
     OR (OLD.delivery_topology<>'FLEXIBLE_STUDIO' AND
        (NEW.window_starts_local<>OLD.window_starts_local OR NEW.window_ends_local<>OLD.window_ends_local));

  SELECT RAISE(ABORT,'DELIVERY_RUNNING_CLASS_WINDOW_CONFLICT')
  WHERE OLD.delivery_topology='FLEXIBLE_STUDIO'
    AND (NEW.window_starts_local>OLD.window_starts_local OR NEW.window_ends_local<OLD.window_ends_local)
    AND EXISTS (
      SELECT 1 FROM enrollments e WHERE e.running_class_id=OLD.id
      AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date(NEW.updated_at))
      AND (e.planned_entry_local_time IS NULL OR e.planned_duration_minutes IS NULL
        OR e.planned_entry_local_time<NEW.window_starts_local
        OR CAST(substr(e.planned_entry_local_time,1,2) AS INTEGER)*60
           + CAST(substr(e.planned_entry_local_time,4,2) AS INTEGER) + e.planned_duration_minutes
           > CAST(substr(NEW.window_ends_local,1,2) AS INTEGER)*60
           + CAST(substr(NEW.window_ends_local,4,2) AS INTEGER))
    );
END;
