-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE syllabus_delivery_windows (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  syllabus_id TEXT NOT NULL REFERENCES syllabi(id) ON DELETE RESTRICT,
  starts_on_local_date TEXT NOT NULL CHECK (
    starts_on_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    AND date(starts_on_local_date)=starts_on_local_date
  ),
  ends_before_local_date TEXT NOT NULL CHECK (
    ends_before_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    AND date(ends_before_local_date)=ends_before_local_date
    AND starts_on_local_date<ends_before_local_date
  ),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_syllabus_delivery_windows_resolve
  ON syllabus_delivery_windows(path_program_id,status,starts_on_local_date,ends_before_local_date);
CREATE TRIGGER syllabus_delivery_window_path_insert
BEFORE INSERT ON syllabus_delivery_windows
WHEN NOT EXISTS (
  SELECT 1 FROM syllabi s
  WHERE s.id=NEW.syllabus_id AND s.path_program_id=NEW.path_program_id
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_DELIVERY_PATH_MISMATCH'); END;

CREATE TRIGGER syllabus_delivery_window_path_update
BEFORE UPDATE OF path_program_id,syllabus_id ON syllabus_delivery_windows
WHEN NOT EXISTS (
  SELECT 1 FROM syllabi s
  WHERE s.id=NEW.syllabus_id AND s.path_program_id=NEW.path_program_id
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_DELIVERY_PATH_MISMATCH'); END;

CREATE TRIGGER syllabus_delivery_window_overlap_insert
BEFORE INSERT ON syllabus_delivery_windows
WHEN NEW.status='ACTIVE' AND EXISTS (
  SELECT 1 FROM syllabus_delivery_windows w
  WHERE w.path_program_id=NEW.path_program_id AND w.status='ACTIVE'
    AND NEW.starts_on_local_date<w.ends_before_local_date
    AND w.starts_on_local_date<NEW.ends_before_local_date
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_DELIVERY_WINDOW_OVERLAP'); END;
CREATE TRIGGER syllabus_delivery_window_overlap_update
BEFORE UPDATE ON syllabus_delivery_windows
WHEN NEW.status='ACTIVE' AND EXISTS (
  SELECT 1 FROM syllabus_delivery_windows w
  WHERE w.id<>OLD.id AND w.path_program_id=NEW.path_program_id AND w.status='ACTIVE'
    AND NEW.starts_on_local_date<w.ends_before_local_date
    AND w.starts_on_local_date<NEW.ends_before_local_date
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_DELIVERY_WINDOW_OVERLAP'); END;

CREATE TRIGGER syllabus_delivery_window_update_guard
BEFORE UPDATE ON syllabus_delivery_windows
WHEN NOT (
  OLD.status='ACTIVE' AND NEW.status='ARCHIVED'
  AND NEW.id=OLD.id
  AND NEW.path_program_id=OLD.path_program_id
  AND NEW.syllabus_id=OLD.syllabus_id
  AND NEW.starts_on_local_date=OLD.starts_on_local_date
  AND NEW.ends_before_local_date=OLD.ends_before_local_date
  AND NEW.provenance_json=OLD.provenance_json
  AND NEW.version=OLD.version+1
  AND NEW.created_at=OLD.created_at
)
BEGIN SELECT RAISE(ABORT,'SYLLABUS_DELIVERY_WINDOW_IMMUTABLE'); END;
CREATE TRIGGER syllabus_delivery_window_delete_guard
BEFORE DELETE ON syllabus_delivery_windows
BEGIN SELECT RAISE(ABORT,'SYLLABUS_DELIVERY_WINDOW_IMMUTABLE'); END;
