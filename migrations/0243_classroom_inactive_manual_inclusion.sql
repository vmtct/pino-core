-- PAP-2917: allow manual classroom inclusion without reactivating a student.
DROP TRIGGER classroom_roster_inclusion_valid_context;
CREATE TRIGGER classroom_roster_inclusion_valid_context BEFORE INSERT ON classroom_roster_inclusions
WHEN NOT EXISTS (
  SELECT 1 FROM running_classes rc
  JOIN learning_spaces space ON space.id=rc.learning_space_id
  JOIN student_profiles student ON student.id=NEW.student_profile_id
  WHERE rc.id=NEW.running_class_id AND rc.center_id=NEW.center_id
    AND rc.status='ACTIVE' AND space.status='ACTIVE' AND student.status IN ('ACTIVE','INACTIVE')
    AND rc.weekday_iso=(CASE CAST(strftime('%w',NEW.local_date) AS INTEGER)
      WHEN 0 THEN 7 ELSE CAST(strftime('%w',NEW.local_date) AS INTEGER) END)
)
OR EXISTS (
  SELECT 1 FROM calendar_exclusions x
  JOIN running_classes rc ON rc.id=NEW.running_class_id
  WHERE x.center_id=NEW.center_id AND x.starts_on_local_date<=NEW.local_date
    AND NEW.local_date<x.ends_before_local_date
    AND x.created_at<=NEW.added_at
    AND (x.archived_at IS NULL OR x.archived_at>NEW.added_at)
    AND (x.scope_type='HOUSE'
      OR (x.scope_type='PATH' AND x.path_program_id=rc.path_program_id)
      OR (x.scope_type='RUNNING_CLASS' AND x.running_class_id=NEW.running_class_id))
)
BEGIN SELECT RAISE(ABORT,'CLASSROOM_ROSTER_CONTEXT_INVALID'); END;
