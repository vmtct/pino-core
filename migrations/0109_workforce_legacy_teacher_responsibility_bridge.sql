-- PAP-467 explicit compatibility bridge provenance.
-- Legacy TEACHER -> SESSION rows remain immutable historical authority; this table records
-- the governed convergence into canonical RunningClass responsibility without rewriting them.
PRAGMA foreign_keys = ON;

-- Upgrade the 0106 responsibility context guard to follow canonical Session replacement lineage.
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

  SELECT RAISE(ABORT,'WORKFORCE_RUNNING_CLASS_RESPONSIBILITY_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    WITH RECURSIVE responsibility_session_lineage AS (
      SELECT s.id,s.replacement_for_session_id,s.running_class_id,s.center_id,s.local_date,
        s.scheduled_starts_local,s.scheduled_ends_local,s.status
      FROM sessions s
      WHERE s.running_class_id=NEW.running_class_id AND s.replacement_for_session_id IS NULL
      UNION ALL
      SELECT child.id,child.replacement_for_session_id,child.running_class_id,child.center_id,child.local_date,
        child.scheduled_starts_local,child.scheduled_ends_local,child.status
      FROM sessions child
      JOIN responsibility_session_lineage parent ON child.replacement_for_session_id=parent.id
    )
    SELECT 1
    FROM workforce_shift_assignments a
    JOIN workforce_shift_templates t ON t.id=a.shift_template_id
    JOIN responsibility_session_lineage s
      ON s.center_id=a.center_id AND s.local_date=a.work_date
    WHERE a.id=NEW.shift_assignment_id
      AND s.status<>'CANCELLED'
      AND substr(s.scheduled_starts_local,12,5)>=t.start_local_time
      AND substr(s.scheduled_ends_local,12,5)<=t.end_local_time
  );
END;

CREATE TABLE workforce_running_class_responsibility_legacy_sources (
  legacy_role_assignment_id TEXT PRIMARY KEY NOT NULL REFERENCES workforce_shift_role_assignments(id) ON DELETE RESTRICT,
  responsibility_id TEXT NOT NULL REFERENCES workforce_running_class_responsibilities(id) ON DELETE RESTRICT,
  migrated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  migrated_at TEXT NOT NULL
);

CREATE INDEX idx_workforce_running_class_responsibility_legacy_sources_responsibility
  ON workforce_running_class_responsibility_legacy_sources(responsibility_id);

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
          SELECT s.id,s.replacement_for_session_id,s.running_class_id
          FROM sessions s WHERE s.id=legacy.target_id
          UNION ALL
          SELECT parent.id,parent.replacement_for_session_id,parent.running_class_id
          FROM sessions parent
          JOIN session_ancestry child ON child.replacement_for_session_id=parent.id
        )
        SELECT 1 FROM session_ancestry root
        WHERE root.replacement_for_session_id IS NULL
          AND root.running_class_id=responsibility.running_class_id
      )
      AND session.center_id=assignment.center_id
      AND session.local_date=assignment.work_date
      AND session.status<>'CANCELLED'
      AND (
        assignment.effective_start_local IS NULL
        OR (
          session.scheduled_starts_local>=assignment.effective_start_local
          AND session.scheduled_ends_local<=assignment.effective_end_local
        )
      )
  );
END;

CREATE TRIGGER workforce_running_class_responsibility_legacy_source_immutable_update
BEFORE UPDATE ON workforce_running_class_responsibility_legacy_sources
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_LEGACY_TEACHER_BRIDGE_IMMUTABLE');
END;

CREATE TRIGGER workforce_running_class_responsibility_legacy_source_immutable_delete
BEFORE DELETE ON workforce_running_class_responsibility_legacy_sources
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_LEGACY_TEACHER_BRIDGE_IMMUTABLE');
END;
