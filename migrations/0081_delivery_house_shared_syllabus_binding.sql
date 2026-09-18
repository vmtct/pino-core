-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
ALTER TABLE sessions ADD COLUMN learning_syllabus_version_id TEXT REFERENCES learning_syllabus_versions(id) ON DELETE RESTRICT;
ALTER TABLE sessions ADD COLUMN last_syllabus_bind_idempotency_key_hash TEXT;

CREATE INDEX idx_sessions_learning_syllabus_version
  ON sessions(learning_syllabus_version_id)
  WHERE learning_syllabus_version_id IS NOT NULL;

CREATE TRIGGER session_learning_syllabus_insert_guard
BEFORE INSERT ON sessions
WHEN NEW.learning_syllabus_version_id IS NOT NULL AND NOT EXISTS (
  SELECT 1
  FROM learning_syllabus_versions v
  JOIN learning_syllabi s ON s.id=v.syllabus_id
  WHERE v.id=NEW.learning_syllabus_version_id
    AND v.state='PUBLISHED'
    AND s.lifecycle='ACTIVE'
    AND (
      (s.owner_type='HOUSE_PATH' AND s.owner_id=NEW.path_program_id)
      OR (
        s.owner_type='HOUSE_CURRICULUM'
        AND EXISTS (
          SELECT 1
          FROM learning_curriculum_path_mappings m
          JOIN learning_curriculum_owners o ON o.id=m.curriculum_owner_id AND o.lifecycle='ACTIVE'
          WHERE m.path_program_id=NEW.path_program_id
            AND m.curriculum_owner_id=s.owner_id
        )
      )
    )
)
BEGIN SELECT RAISE(ABORT,'SESSION_SYLLABUS_BINDING_INVALID'); END;

CREATE TRIGGER session_learning_syllabus_update_guard
BEFORE UPDATE OF learning_syllabus_version_id ON sessions
WHEN NEW.learning_syllabus_version_id IS NOT OLD.learning_syllabus_version_id
BEGIN
  SELECT RAISE(ABORT,'SESSION_SYLLABUS_BINDING_FROZEN')
  WHERE OLD.status<>'SCHEDULED'
     OR EXISTS(SELECT 1 FROM session_participations p WHERE p.session_id=OLD.id);

  SELECT RAISE(ABORT,'SESSION_SYLLABUS_BINDING_INVALID')
  WHERE OLD.learning_syllabus_version_id IS NOT NULL
    AND NEW.learning_syllabus_version_id IS NULL;

  SELECT RAISE(ABORT,'SESSION_SYLLABUS_BINDING_INVALID')
  WHERE NEW.learning_syllabus_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM learning_syllabus_versions v
    JOIN learning_syllabi s ON s.id=v.syllabus_id
    WHERE v.id=NEW.learning_syllabus_version_id
      AND v.state='PUBLISHED'
      AND s.lifecycle='ACTIVE'
      AND (
        (s.owner_type='HOUSE_PATH' AND s.owner_id=NEW.path_program_id)
        OR (
          s.owner_type='HOUSE_CURRICULUM'
          AND EXISTS (
            SELECT 1
            FROM learning_curriculum_path_mappings m
            JOIN learning_curriculum_owners o ON o.id=m.curriculum_owner_id AND o.lifecycle='ACTIVE'
            WHERE m.path_program_id=NEW.path_program_id
              AND m.curriculum_owner_id=s.owner_id
          )
        )
      )
  );
END;
