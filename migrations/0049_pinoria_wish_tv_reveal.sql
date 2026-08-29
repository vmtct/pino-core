-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

ALTER TABLE pinoria_wish_draws ADD COLUMN center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT;
ALTER TABLE pinoria_wish_draws ADD COLUMN visit_id TEXT REFERENCES student_visits(id) ON DELETE RESTRICT;

CREATE TRIGGER pinoria_wish_draw_visit_guard BEFORE INSERT ON pinoria_wish_draws
WHEN NEW.center_id IS NULL OR NEW.visit_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM student_visits v
  WHERE v.id=NEW.visit_id AND v.student_profile_id=NEW.student_profile_id
    AND v.center_id=NEW.center_id AND v.checked_out_at IS NULL
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_VISIT_CONTEXT_INVALID'); END;

ALTER TABLE pinoria_wish_outbox_events ADD COLUMN center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT;
ALTER TABLE pinoria_wish_outbox_events ADD COLUMN student_profile_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT;
ALTER TABLE pinoria_wish_outbox_events ADD COLUMN visit_id TEXT REFERENCES student_visits(id) ON DELETE RESTRICT;
ALTER TABLE pinoria_wish_outbox_events ADD COLUMN completed_at TEXT;
CREATE TRIGGER pinoria_wish_outbox_context_guard BEFORE INSERT ON pinoria_wish_outbox_events
WHEN NEW.center_id IS NULL OR NEW.student_profile_id IS NULL OR NEW.visit_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM pinoria_wish_draws d
  WHERE d.id=NEW.draw_id AND d.center_id=NEW.center_id
    AND d.student_profile_id=NEW.student_profile_id AND d.visit_id=NEW.visit_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_REVEAL_CONTEXT_INVALID'); END;

DROP TRIGGER pinoria_wish_outbox_guard;
CREATE TRIGGER pinoria_wish_outbox_guard BEFORE UPDATE ON pinoria_wish_outbox_events
WHEN NOT (
  NEW.sequence=OLD.sequence AND NEW.id=OLD.id AND NEW.draw_id=OLD.draw_id
  AND NEW.event_type=OLD.event_type AND NEW.payload_json=OLD.payload_json
  AND NEW.created_at=OLD.created_at AND NEW.center_id IS OLD.center_id
  AND NEW.student_profile_id IS OLD.student_profile_id AND NEW.visit_id IS OLD.visit_id
  AND (
    (OLD.published_at IS NULL AND NEW.published_at IS NOT NULL
      AND OLD.completed_at IS NULL AND NEW.completed_at IS NULL)
    OR (OLD.published_at IS NOT NULL AND NEW.published_at=OLD.published_at
      AND OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL)
  )
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WISH_OUTBOX_IMMUTABLE'); END;

CREATE UNIQUE INDEX idx_pinoria_wish_reveal_one_active_center
  ON pinoria_wish_outbox_events(center_id)
  WHERE center_id IS NOT NULL AND published_at IS NOT NULL AND completed_at IS NULL;
CREATE INDEX idx_pinoria_wish_reveal_center_queue
  ON pinoria_wish_outbox_events(center_id,published_at,completed_at,sequence);
