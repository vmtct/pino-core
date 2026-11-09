-- PAP-1744 / Epic PAP-1676 MISSION-ASSIGNMENT.
-- Extend 0109 canonical TEACHER/TA context guard to verified Session-free
-- projected RunningClass occurrences. No table change, no legacy rewrite.
-- Existing Session lineage, TEACHER conflict, cancellation and parent guards remain.
PRAGMA foreign_keys = ON;

DROP TRIGGER workforce_running_class_responsibility_context_insert;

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

  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_TEACHER_CONFLICT')
  WHERE NEW.role_type='TEACHER' AND EXISTS (
    SELECT 1 FROM workforce_shift_role_assignments legacy
    JOIN workforce_shift_assignments legacy_assignment ON legacy_assignment.id=legacy.shift_assignment_id
    JOIN workforce_shift_assignments incoming_assignment ON incoming_assignment.id=NEW.shift_assignment_id
    WHERE legacy.status='ACTIVE' AND legacy.role_type='TEACHER' AND legacy.target_type='SESSION'
      AND legacy_assignment.status='ACTIVE' AND legacy_assignment.id<>NEW.shift_assignment_id
      AND legacy_assignment.center_id=incoming_assignment.center_id
      AND legacy_assignment.work_date=incoming_assignment.work_date
      AND EXISTS (
        WITH RECURSIVE session_ancestry AS (
          SELECT s.id,s.replacement_for_session_id,s.running_class_id,s.center_id,s.local_date,s.status
          FROM sessions s WHERE s.id=legacy.target_id
          UNION ALL
          SELECT parent.id,parent.replacement_for_session_id,parent.running_class_id,parent.center_id,parent.local_date,parent.status
          FROM sessions parent JOIN session_ancestry child ON child.replacement_for_session_id=parent.id
        )
        SELECT 1 FROM session_ancestry root
        WHERE root.replacement_for_session_id IS NULL
          AND root.running_class_id=NEW.running_class_id
          AND NOT EXISTS (SELECT 1 FROM session_ancestry node
            WHERE node.center_id<>legacy_assignment.center_id OR node.local_date<>legacy_assignment.work_date
               OR (node.id<>legacy.target_id AND node.status<>'CANCELLED'))
      )
  );

  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    WITH RECURSIVE responsibility_session_lineage AS (
      SELECT s.id,s.id root_session_id,s.replacement_for_session_id,s.running_class_id,s.center_id,s.local_date,
        s.scheduled_starts_local,s.scheduled_ends_local,s.status,0 replacement_depth,1 lineage_valid
      FROM sessions s
      WHERE s.running_class_id=NEW.running_class_id AND s.replacement_for_session_id IS NULL
      UNION ALL
      SELECT child.id,parent.root_session_id,child.replacement_for_session_id,child.running_class_id,child.center_id,child.local_date,
        child.scheduled_starts_local,child.scheduled_ends_local,child.status,parent.replacement_depth+1,
        CASE WHEN parent.lineage_valid=1 AND parent.status='CANCELLED'
          AND child.center_id=parent.center_id AND child.local_date=parent.local_date THEN 1 ELSE 0 END
      FROM sessions child
      JOIN responsibility_session_lineage parent ON child.replacement_for_session_id=parent.id
    )
    SELECT 1
    FROM workforce_shift_assignments a
    JOIN workforce_shift_templates t ON t.id=a.shift_template_id
    JOIN responsibility_session_lineage s
      ON s.center_id=a.center_id AND s.local_date=a.work_date
    WHERE a.id=NEW.shift_assignment_id
      AND s.lineage_valid=1
      AND s.status<>'CANCELLED'
      AND substr(s.scheduled_starts_local,12,5)>=t.start_local_time
      AND substr(s.scheduled_ends_local,12,5)<=t.end_local_time
  ) AND NOT EXISTS (
    -- PAP-1744: canonical Session-free occurrence, no fake Session lineage.
    -- Matched to OccurrenceResolver's active class/space/weekday/window/exclusion
    -- projection at the SAME atomic transaction as TEACHER responsibility insert.
    SELECT 1
    FROM workforce_shift_assignments a
    JOIN workforce_shift_templates t ON t.id=a.shift_template_id
    JOIN running_classes rc ON rc.id=NEW.running_class_id
    JOIN learning_spaces space ON space.id=rc.learning_space_id
    WHERE a.id=NEW.shift_assignment_id
      AND a.status='ACTIVE'
      AND t.status='ACTIVE'
      AND (t.scope_type='GLOBAL' OR t.center_id=a.center_id)
      AND rc.center_id=a.center_id
      AND rc.status='ACTIVE' AND space.status='ACTIVE'
      AND rc.weekday_iso=((CAST(strftime('%w',a.work_date) AS INTEGER)+6)%7)+1
      AND rc.window_starts_local<rc.window_ends_local
      AND rc.window_starts_local>=t.start_local_time
      AND rc.window_ends_local<=t.end_local_time
      AND NOT EXISTS (
        SELECT 1 FROM sessions materialized
        WHERE materialized.running_class_id=rc.id AND materialized.local_date=a.work_date
      )
      AND (
        a.coverage_mode='FULL_SHIFT'
        OR (
          a.coverage_mode='CUSTOM_RANGE'
          AND a.effective_start_local<=a.work_date||'T'||rc.window_starts_local
          AND a.effective_end_local>=a.work_date||'T'||rc.window_ends_local
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM calendar_exclusions exclusion
        WHERE exclusion.center_id=a.center_id
          AND exclusion.starts_on_local_date<=a.work_date
          AND exclusion.ends_before_local_date>a.work_date
          AND exclusion.created_at<=a.assigned_at
          AND (exclusion.archived_at IS NULL OR exclusion.archived_at>a.assigned_at)
          AND (
            exclusion.scope_type='HOUSE'
            OR (exclusion.scope_type='PATH' AND exclusion.path_program_id=rc.path_program_id)
            OR (exclusion.scope_type='RUNNING_CLASS' AND exclusion.running_class_id=rc.id)
          )
      )
  );
END;
