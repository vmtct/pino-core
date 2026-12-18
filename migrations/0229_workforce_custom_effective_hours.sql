DROP TRIGGER workforce_shift_coverage_insert_guard;
CREATE TRIGGER workforce_shift_coverage_insert_guard
BEFORE INSERT ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_RANGE_PAIR_REQUIRED')
  WHERE (NEW.effective_start_local IS NULL) <> (NEW.effective_end_local IS NULL);
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_RANGE_INVALID')
  WHERE NEW.effective_start_local IS NOT NULL AND NEW.effective_end_local <= NEW.effective_start_local;
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_SOURCE_INVALID')
  WHERE NEW.coverage_source_json IS NOT NULL AND json_valid(NEW.coverage_source_json)=0;
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_DATE_INVALID')
  WHERE NEW.effective_start_local IS NOT NULL
    AND (substr(NEW.effective_start_local,1,10)<>NEW.work_date OR substr(NEW.effective_end_local,1,10)<>NEW.work_date);
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_OUTSIDE_TEMPLATE')
  WHERE NEW.coverage_mode<>'CUSTOM_RANGE' AND NEW.effective_start_local IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workforce_shift_templates t
    WHERE t.id=NEW.shift_template_id
      AND substr(NEW.effective_start_local,12,5)>=t.start_local_time
      AND substr(NEW.effective_end_local,12,5)<=t.end_local_time
  );
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_DECISION_REQUIRED')
  WHERE NEW.coverage_decided_by_user_id IS NULL
    OR NEW.coverage_decided_at IS NULL
    OR NEW.coverage_decided_by_user_id<>NEW.assigned_by_user_id
    OR NEW.coverage_decided_at<>NEW.assigned_at;
  SELECT RAISE(ABORT,'WORKFORCE_SHIFT_COVERAGE_MODE_TIME_BASIS_INVALID')
  WHERE NEW.time_basis='TEACHING_SESSIONS' AND NEW.coverage_mode<>'CLASSROOM_TIME';
  SELECT RAISE(ABORT,'WORKFORCE_FULL_SHIFT_COVERAGE_INVALID')
  WHERE NEW.coverage_mode='FULL_SHIFT' AND (
    NEW.time_basis<>'SHIFT_TEMPLATE'
    OR NEW.effective_start_local IS NULL
    OR NEW.coverage_source_json IS NULL
    OR json_extract(NEW.coverage_source_json,'$.sourceType')<>'SHIFT_TEMPLATE'
    OR json_extract(NEW.coverage_source_json,'$.shiftTemplateId')<>NEW.shift_template_id
    OR NOT EXISTS (
      SELECT 1 FROM workforce_shift_templates t
      WHERE t.id=NEW.shift_template_id
        AND NEW.effective_start_local=NEW.work_date||'T'||t.start_local_time
        AND NEW.effective_end_local=NEW.work_date||'T'||t.end_local_time
    )
  );
  SELECT RAISE(ABORT,'WORKFORCE_CUSTOM_COVERAGE_INVALID')
  WHERE NEW.coverage_mode='CUSTOM_RANGE' AND (
    NEW.time_basis<>'SHIFT_TEMPLATE'
    OR NEW.effective_start_local IS NULL
    OR NEW.coverage_source_json IS NULL
    OR json_extract(NEW.coverage_source_json,'$.sourceType')<>'MANAGER_CUSTOM'
  );
  SELECT RAISE(ABORT,'WORKFORCE_CLASSROOM_COVERAGE_INVALID')
  WHERE NEW.coverage_mode='CLASSROOM_TIME' AND (
    NEW.coverage_source_json IS NULL
    OR COALESCE(json_array_length(NEW.coverage_source_json,'$.sessionIds'),0)<1
    OR (
      NEW.time_basis='SHIFT_TEMPLATE' AND (
        NEW.effective_start_local IS NULL
        OR json_extract(NEW.coverage_source_json,'$.sourceType')<>'SESSION_SET'
      )
    )
    OR (
      NEW.time_basis='TEACHING_SESSIONS' AND (
        NEW.effective_start_local IS NOT NULL
        OR NEW.effective_end_local IS NOT NULL
        OR json_extract(NEW.coverage_source_json,'$.sourceType')<>'LEGACY_TEACHING_SESSIONS'
      )
    )
  );
END;

DROP TRIGGER workforce_staff_duty_instance_source_context_insert;
CREATE TRIGGER workforce_staff_duty_instance_source_context_insert
BEFORE INSERT ON workforce_staff_duty_instance_sources
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_SOURCE_LINEAGE_NOT_UNIQUE')
  WHERE NOT EXISTS (
    WITH RECURSIVE
    duty_context(center_id,work_date) AS (
      SELECT center_id,work_date FROM workforce_staff_duty_instances WHERE id=NEW.duty_instance_id
    ),
    lineage(id,status,replacement_for_session_id,eligible) AS (
      SELECT root.id,root.status,root.replacement_for_session_id,
        CASE WHEN root.center_id=(SELECT center_id FROM duty_context)
          AND root.local_date=(SELECT work_date FROM duty_context) THEN 1 ELSE 0 END
      FROM sessions root
      WHERE root.id=NEW.root_session_id
      UNION ALL
      SELECT child.id,child.status,child.replacement_for_session_id,
        CASE WHEN parent.eligible=1 AND parent.status='CANCELLED'
          AND EXISTS (
            SELECT 1 FROM sessions lineage_parent
            WHERE lineage_parent.id=parent.id
              AND lineage_parent.center_id=(SELECT center_id FROM duty_context)
              AND lineage_parent.local_date=(SELECT work_date FROM duty_context)
          ) THEN 1 ELSE 0 END
      FROM sessions child
      JOIN lineage parent ON child.replacement_for_session_id=parent.id
    )
    SELECT 1
    FROM lineage selected
    WHERE selected.id=NEW.session_id
      AND selected.eligible=1
      AND selected.status<>'CANCELLED'
      AND (
        SELECT count(*) FROM lineage candidate
        WHERE candidate.eligible=1 AND candidate.status<>'CANCELLED'
      )=1
  );
  SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_SOURCE_OUTSIDE_ASSIGNMENT_COVERAGE')
  WHERE EXISTS (
    SELECT 1 FROM workforce_staff_duty_instances d
    JOIN workforce_shift_assignments a ON a.id=d.shift_assignment_id
    JOIN sessions s ON s.id=NEW.session_id
    WHERE d.id=NEW.duty_instance_id
      AND a.coverage_mode<>'CUSTOM_RANGE' AND a.effective_start_local IS NOT NULL
      AND (
        s.scheduled_starts_local<a.effective_start_local
        OR s.scheduled_ends_local>a.effective_end_local
      )
  );
  SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_SOURCE_TARGET_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_staff_duty_instances d
    JOIN workforce_shift_assignments a ON a.id=d.shift_assignment_id
    JOIN workforce_running_class_responsibilities r ON r.id=NEW.responsibility_id
    JOIN sessions root ON root.id=NEW.root_session_id
    JOIN sessions s ON s.id=NEW.session_id
    WHERE d.id=NEW.duty_instance_id
      AND a.status='ACTIVE'
      AND r.status='ACTIVE'
      AND r.shift_assignment_id=d.shift_assignment_id
      AND r.running_class_id=NEW.running_class_id
      AND root.running_class_id=NEW.running_class_id
      AND root.center_id=d.center_id AND root.local_date=d.work_date
      AND s.center_id=d.center_id AND s.local_date=d.work_date
      AND s.status<>'CANCELLED'
      AND s.learning_space_id=NEW.learning_space_id
      AND d.target_type='SPACE' AND d.target_id=NEW.learning_space_id
  );
END;

DROP TRIGGER workforce_running_class_responsibility_legacy_source_insert_guard;
CREATE TRIGGER workforce_running_class_responsibility_legacy_source_insert_guard
BEFORE INSERT ON workforce_running_class_responsibility_legacy_sources
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_LEGACY_TEACHER_BRIDGE_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1
    FROM workforce_shift_role_assignments legacy
    JOIN workforce_running_class_responsibilities responsibility
      ON responsibility.id=NEW.responsibility_id
    JOIN workforce_shift_assignments assignment
      ON assignment.id=legacy.shift_assignment_id
    JOIN sessions session
      ON session.id=legacy.target_id
    WHERE legacy.id=NEW.legacy_role_assignment_id
      AND legacy.status='ACTIVE'
      AND legacy.role_type='TEACHER'
      AND legacy.target_type='SESSION'
      AND responsibility.status='ACTIVE'
      AND responsibility.role_type='TEACHER'
      AND responsibility.shift_assignment_id=legacy.shift_assignment_id
      AND EXISTS (
        WITH RECURSIVE session_ancestry AS (
          SELECT s.id,s.replacement_for_session_id,s.running_class_id,s.center_id,s.local_date,s.status
          FROM sessions s WHERE s.id=legacy.target_id
          UNION ALL
          SELECT parent.id,parent.replacement_for_session_id,parent.running_class_id,parent.center_id,parent.local_date,parent.status
          FROM sessions parent
          JOIN session_ancestry child ON child.replacement_for_session_id=parent.id
        )
        SELECT 1 FROM session_ancestry root
        WHERE root.replacement_for_session_id IS NULL
          AND root.running_class_id=responsibility.running_class_id
          AND NOT EXISTS (SELECT 1 FROM session_ancestry node
            WHERE node.center_id<>assignment.center_id OR node.local_date<>assignment.work_date
               OR (node.id<>legacy.target_id AND node.status<>'CANCELLED'))
      )
      AND session.center_id=assignment.center_id
      AND session.local_date=assignment.work_date
      AND session.status<>'CANCELLED'
      AND (
        assignment.coverage_mode='CUSTOM_RANGE' OR assignment.effective_start_local IS NULL
        OR (
          session.scheduled_starts_local>=assignment.effective_start_local
          AND session.scheduled_ends_local<=assignment.effective_end_local
        )
      )
  );
END;

DROP TRIGGER workforce_shift_assignment_context_insert;
CREATE TRIGGER workforce_shift_assignment_context_insert
BEFORE INSERT ON workforce_shift_assignments
BEGIN
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_CREATE_ACTIVE_ONLY')
  WHERE NEW.status <> 'ACTIVE';
  SELECT RAISE(ABORT, 'WORKFORCE_SHIFT_TEMPLATE_CENTER_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_shift_templates
    WHERE id = NEW.shift_template_id AND (scope_type='GLOBAL' OR center_id = NEW.center_id) AND status = 'ACTIVE'
  );
  SELECT RAISE(ABORT, 'WORKFORCE_TERM_WEEK_CONTEXT_INVALID')
  WHERE NEW.term_week_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM term_weeks tw JOIN terms t ON t.id = tw.term_id
    WHERE tw.id = NEW.term_week_id
      AND (t.scope_type='GLOBAL' OR t.center_id=NEW.center_id) AND EXISTS(SELECT 1 FROM centers c WHERE c.id=NEW.center_id AND c.status='active')
      AND NEW.work_date BETWEEN tw.start_date AND tw.end_date
  );
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_REPLACEMENT_INVALID')
  WHERE NEW.replaces_assignment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM workforce_shift_assignments old
    WHERE old.id = NEW.replaces_assignment_id
      AND old.status = 'CANCELLED'
      AND old.staff_member_id = NEW.staff_member_id
      AND old.center_id = NEW.center_id
      AND old.work_date = NEW.work_date
  );
  SELECT RAISE(ABORT, 'WORKFORCE_ASSIGNMENT_OVERLAP')
  WHERE NEW.status = 'ACTIVE' AND EXISTS (
    SELECT 1
    FROM workforce_shift_assignments existing
    JOIN workforce_shift_templates existing_template ON existing_template.id = existing.shift_template_id
    JOIN workforce_shift_templates new_template ON new_template.id = NEW.shift_template_id
    WHERE existing.status = 'ACTIVE'
      AND existing.staff_member_id = NEW.staff_member_id
      AND existing.work_date = NEW.work_date
      AND CASE WHEN NEW.coverage_mode='CUSTOM_RANGE' OR existing.coverage_mode='CUSTOM_RANGE' THEN
        COALESCE(substr(NEW.effective_start_local,12,5),new_template.start_local_time) < COALESCE(substr(existing.effective_end_local,12,5),existing_template.end_local_time)
        AND COALESCE(substr(NEW.effective_end_local,12,5),new_template.end_local_time) > COALESCE(substr(existing.effective_start_local,12,5),existing_template.start_local_time)
      ELSE new_template.start_local_time < existing_template.end_local_time
        AND new_template.end_local_time > existing_template.start_local_time END
  );
END;

DROP TRIGGER workforce_running_class_responsibility_context_insert;
CREATE TRIGGER workforce_running_class_responsibility_context_insert
BEFORE INSERT ON workforce_running_class_responsibilities
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_PARENT_INACTIVE')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    WHERE a.id=NEW.shift_assignment_id AND a.status='ACTIVE'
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
          AND a.effective_start_local IS NOT NULL AND a.effective_end_local>a.effective_start_local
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
