PRAGMA foreign_keys = ON;

CREATE TABLE workforce_staff_duty_instances (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  shift_assignment_id TEXT NOT NULL REFERENCES workforce_shift_assignments(id) ON DELETE RESTRICT,
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  work_date TEXT NOT NULL CHECK (work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(work_date)=work_date),
  definition_ref TEXT NOT NULL CHECK (length(trim(definition_ref)) BETWEEN 1 AND 160),
  target_type TEXT NOT NULL CHECK (target_type='SPACE'),
  target_id TEXT NOT NULL REFERENCES learning_spaces(id) ON DELETE RESTRICT,
  dedupe_scope TEXT NOT NULL CHECK (dedupe_scope='SHIFT_SPACE'),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(shift_assignment_id,definition_ref,target_type,target_id)
);

CREATE INDEX idx_workforce_staff_duty_instances_staff_date
ON workforce_staff_duty_instances(staff_member_id,center_id,work_date);

CREATE TRIGGER workforce_staff_duty_instance_context_insert
BEFORE INSERT ON workforce_staff_duty_instances
BEGIN
  SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_SHIFT_CONTEXT_INVALID')
  WHERE NOT EXISTS (
    SELECT 1 FROM workforce_shift_assignments a
    WHERE a.id=NEW.shift_assignment_id AND a.status='ACTIVE'
      AND a.staff_member_id=NEW.staff_member_id AND a.center_id=NEW.center_id AND a.work_date=NEW.work_date
  );
  SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_SPACE_CENTER_MISMATCH')
  WHERE NOT EXISTS (
    SELECT 1 FROM learning_spaces ls WHERE ls.id=NEW.target_id AND ls.center_id=NEW.center_id
  );
END;

CREATE TRIGGER workforce_staff_duty_instance_immutable_update
BEFORE UPDATE ON workforce_staff_duty_instances
BEGIN SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_INSTANCE_IMMUTABLE'); END;

CREATE TRIGGER workforce_staff_duty_instance_immutable_delete
BEFORE DELETE ON workforce_staff_duty_instances
BEGIN SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_INSTANCE_IMMUTABLE'); END;

CREATE TABLE workforce_staff_duty_instance_sources (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  duty_instance_id TEXT NOT NULL REFERENCES workforce_staff_duty_instances(id) ON DELETE RESTRICT,
  responsibility_id TEXT NOT NULL REFERENCES workforce_running_class_responsibilities(id) ON DELETE RESTRICT,
  running_class_id TEXT NOT NULL REFERENCES running_classes(id) ON DELETE RESTRICT,
  root_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  learning_space_id TEXT NOT NULL REFERENCES learning_spaces(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  UNIQUE(duty_instance_id,responsibility_id,session_id)
);

CREATE INDEX idx_workforce_staff_duty_instance_sources_instance
ON workforce_staff_duty_instance_sources(duty_instance_id,running_class_id,session_id);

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
      AND a.effective_start_local IS NOT NULL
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

CREATE TRIGGER workforce_staff_duty_instance_source_immutable_update
BEFORE UPDATE ON workforce_staff_duty_instance_sources
BEGIN SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_SOURCE_IMMUTABLE'); END;

CREATE TRIGGER workforce_staff_duty_instance_source_immutable_delete
BEFORE DELETE ON workforce_staff_duty_instance_sources
BEGIN SELECT RAISE(ABORT,'WORKFORCE_STAFF_DUTY_SOURCE_IMMUTABLE'); END;
