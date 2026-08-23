PRAGMA foreign_keys = ON;

CREATE TABLE calendar_exclusions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('HOUSE','PATH','RUNNING_CLASS')),
  path_program_id TEXT REFERENCES path_programs(id) ON DELETE RESTRICT,
  running_class_id TEXT REFERENCES running_classes(id) ON DELETE RESTRICT,
  starts_on_local_date TEXT NOT NULL CHECK (
    starts_on_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    AND date(starts_on_local_date)=starts_on_local_date
  ),
  ends_before_local_date TEXT NOT NULL CHECK (
    ends_before_local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    AND date(ends_before_local_date)=ends_before_local_date
    AND starts_on_local_date<ends_before_local_date
  ),
  reason TEXT NOT NULL CHECK (reason IN ('PUBLIC_HOLIDAY','HOUSE_CLOSURE','MAINTENANCE','STAFF_EVENT','ACADEMIC_BREAK','OTHER')),
  reason_detail TEXT CHECK (reason_detail IS NULL OR length(trim(reason_detail)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  archived_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  archived_at TEXT,
  archive_reason TEXT CHECK (archive_reason IS NULL OR length(trim(archive_reason)) BETWEEN 1 AND 500),
  CHECK (
    (scope_type='HOUSE' AND path_program_id IS NULL AND running_class_id IS NULL)
    OR (scope_type='PATH' AND path_program_id IS NOT NULL AND running_class_id IS NULL)
    OR (scope_type='RUNNING_CLASS' AND path_program_id IS NULL AND running_class_id IS NOT NULL)
  ),
  CHECK (reason<>'OTHER' OR reason_detail IS NOT NULL),
  CHECK (
    (status='ACTIVE' AND archived_by_user_id IS NULL AND archived_at IS NULL AND archive_reason IS NULL)
    OR (status='ARCHIVED' AND archived_by_user_id IS NOT NULL AND archived_at IS NOT NULL)
  )
);

CREATE INDEX idx_calendar_exclusions_center_dates
  ON calendar_exclusions(center_id,status,starts_on_local_date,ends_before_local_date);
CREATE INDEX idx_calendar_exclusions_path_dates
  ON calendar_exclusions(center_id,path_program_id,status,starts_on_local_date,ends_before_local_date)
  WHERE scope_type='PATH';
CREATE INDEX idx_calendar_exclusions_class_dates
  ON calendar_exclusions(running_class_id,status,starts_on_local_date,ends_before_local_date)
  WHERE scope_type='RUNNING_CLASS';

CREATE TRIGGER calendar_exclusion_running_class_center_insert
BEFORE INSERT ON calendar_exclusions
WHEN NEW.scope_type='RUNNING_CLASS' AND NOT EXISTS (
  SELECT 1 FROM running_classes
  WHERE id=NEW.running_class_id AND center_id=NEW.center_id
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_CALENDAR_SCOPE_INVALID'); END;

CREATE TRIGGER calendar_exclusion_running_class_center_update
BEFORE UPDATE OF center_id,scope_type,running_class_id ON calendar_exclusions
WHEN NEW.scope_type='RUNNING_CLASS' AND NOT EXISTS (
  SELECT 1 FROM running_classes
  WHERE id=NEW.running_class_id AND center_id=NEW.center_id
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_CALENDAR_SCOPE_INVALID'); END;

CREATE TRIGGER calendar_exclusion_structural_immutable
BEFORE UPDATE OF center_id,scope_type,path_program_id,running_class_id,starts_on_local_date,ends_before_local_date,reason,reason_detail ON calendar_exclusions
WHEN NEW.center_id<>OLD.center_id
  OR NEW.scope_type<>OLD.scope_type
  OR NEW.path_program_id IS NOT OLD.path_program_id
  OR NEW.running_class_id IS NOT OLD.running_class_id
  OR NEW.starts_on_local_date<>OLD.starts_on_local_date
  OR NEW.ends_before_local_date<>OLD.ends_before_local_date
  OR NEW.reason<>OLD.reason
  OR NEW.reason_detail IS NOT OLD.reason_detail
BEGIN SELECT RAISE(ABORT,'DELIVERY_CALENDAR_STRUCTURAL_IMMUTABLE'); END;

CREATE TRIGGER calendar_exclusion_archived_immutable
BEFORE UPDATE ON calendar_exclusions
WHEN OLD.status='ARCHIVED'
BEGIN SELECT RAISE(ABORT,'ARCHIVED_RECORD_IMMUTABLE'); END;

CREATE TRIGGER calendar_exclusion_delete_guard
BEFORE DELETE ON calendar_exclusions
BEGIN SELECT RAISE(ABORT,'CALENDAR_EXCLUSION_HISTORY_IMMUTABLE'); END;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  path_program_id TEXT NOT NULL REFERENCES path_programs(id) ON DELETE RESTRICT,
  learning_space_id TEXT REFERENCES learning_spaces(id) ON DELETE RESTRICT,
  running_class_id TEXT REFERENCES running_classes(id) ON DELETE RESTRICT,
  local_date TEXT NOT NULL CHECK (
    local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    AND date(local_date)=local_date
  ),
  scheduled_starts_local TEXT NOT NULL CHECK (
    length(scheduled_starts_local)=16
    AND substr(scheduled_starts_local,11,1)='T'
    AND substr(scheduled_starts_local,1,10)=local_date
    AND strftime('%H:%M',substr(scheduled_starts_local,12,5))=substr(scheduled_starts_local,12,5)
  ),
  scheduled_ends_local TEXT NOT NULL CHECK (
    length(scheduled_ends_local)=16
    AND substr(scheduled_ends_local,11,1)='T'
    AND substr(scheduled_ends_local,1,10)=local_date
    AND strftime('%H:%M',substr(scheduled_ends_local,12,5))=substr(scheduled_ends_local,12,5)
    AND scheduled_ends_local>scheduled_starts_local
  ),
  scheduled_starts_at TEXT NOT NULL,
  scheduled_ends_at TEXT NOT NULL CHECK (scheduled_ends_at>scheduled_starts_at),
  time_zone TEXT NOT NULL CHECK (length(trim(time_zone)) BETWEEN 1 AND 128),
  delivery_topology TEXT CHECK (delivery_topology IS NULL OR delivery_topology IN ('FIXED_COHORT','FLEXIBLE_STUDIO','OVERLAPPING_COHORT')),
  primary_syllabus_id TEXT REFERENCES syllabi(id) ON DELETE RESTRICT,
  running_class_version INTEGER CHECK (running_class_version IS NULL OR running_class_version>0),
  resolver_version TEXT CHECK (resolver_version IS NULL OR length(trim(resolver_version)) BETWEEN 1 AND 96),
  calendar_provenance_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(calendar_provenance_json)),
  optimal_concurrent_capacity INTEGER CHECK (optimal_concurrent_capacity IS NULL OR optimal_concurrent_capacity>0),
  hard_concurrent_capacity INTEGER CHECK (hard_concurrent_capacity IS NULL OR hard_concurrent_capacity>0),
  replacement_for_session_id TEXT REFERENCES sessions(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','DELIVERED','CANCELLED','INTERRUPTED')),
  delivered_at TEXT,
  delivered_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancelled_at TEXT,
  cancelled_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 500),
  interrupted_at TEXT,
  interrupted_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  interruption_reason TEXT CHECK (interruption_reason IS NULL OR length(trim(interruption_reason)) BETWEEN 1 AND 500),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (hard_concurrent_capacity IS NULL OR optimal_concurrent_capacity IS NOT NULL AND hard_concurrent_capacity>=optimal_concurrent_capacity),
  CHECK (replacement_for_session_id IS NULL OR replacement_for_session_id<>id),
  CHECK (
    (running_class_id IS NOT NULL AND learning_space_id IS NOT NULL AND running_class_version IS NOT NULL AND resolver_version IS NOT NULL AND delivery_topology IS NOT NULL AND optimal_concurrent_capacity IS NOT NULL)
    OR (running_class_id IS NULL AND running_class_version IS NULL AND resolver_version IS NULL AND delivery_topology IS NULL AND optimal_concurrent_capacity IS NULL AND hard_concurrent_capacity IS NULL)
  ),
  CHECK (
    (status='SCHEDULED' AND delivered_at IS NULL AND delivered_by_user_id IS NULL AND cancelled_at IS NULL AND cancelled_by_user_id IS NULL AND cancellation_reason IS NULL AND interrupted_at IS NULL AND interrupted_by_user_id IS NULL AND interruption_reason IS NULL)
    OR (status='DELIVERED' AND delivered_at IS NOT NULL AND delivered_by_user_id IS NOT NULL AND cancelled_at IS NULL AND cancelled_by_user_id IS NULL AND cancellation_reason IS NULL AND interrupted_at IS NULL AND interrupted_by_user_id IS NULL AND interruption_reason IS NULL)
    OR (status='CANCELLED' AND delivered_at IS NULL AND delivered_by_user_id IS NULL AND cancelled_at IS NOT NULL AND cancelled_by_user_id IS NOT NULL AND cancellation_reason IS NOT NULL AND interrupted_at IS NULL AND interrupted_by_user_id IS NULL AND interruption_reason IS NULL)
    OR (status='INTERRUPTED' AND delivered_at IS NULL AND delivered_by_user_id IS NULL AND cancelled_at IS NULL AND cancelled_by_user_id IS NULL AND cancellation_reason IS NULL AND interrupted_at IS NOT NULL AND interrupted_by_user_id IS NOT NULL AND interruption_reason IS NOT NULL)
  )
);

CREATE UNIQUE INDEX idx_sessions_recurring_occurrence
  ON sessions(running_class_id,local_date)
  WHERE running_class_id IS NOT NULL;
CREATE INDEX idx_sessions_center_date ON sessions(center_id,local_date,status);
CREATE INDEX idx_sessions_path_date ON sessions(path_program_id,local_date,status);
CREATE INDEX idx_sessions_replacement ON sessions(replacement_for_session_id)
  WHERE replacement_for_session_id IS NOT NULL;

CREATE TRIGGER session_running_class_truth_insert
BEFORE INSERT ON sessions
WHEN NEW.running_class_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM running_classes
  WHERE id=NEW.running_class_id
    AND center_id=NEW.center_id
    AND path_program_id=NEW.path_program_id
    AND learning_space_id=NEW.learning_space_id
)
BEGIN SELECT RAISE(ABORT,'SESSION_RUNNING_CLASS_MISMATCH'); END;

CREATE TRIGGER session_running_class_truth_update
BEFORE UPDATE OF center_id,path_program_id,learning_space_id,running_class_id ON sessions
WHEN NEW.running_class_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM running_classes
  WHERE id=NEW.running_class_id
    AND center_id=NEW.center_id
    AND path_program_id=NEW.path_program_id
    AND learning_space_id=NEW.learning_space_id
)
BEGIN SELECT RAISE(ABORT,'SESSION_RUNNING_CLASS_MISMATCH'); END;

CREATE TRIGGER session_standalone_space_center_insert
BEFORE INSERT ON sessions
WHEN NEW.running_class_id IS NULL AND NEW.learning_space_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM learning_spaces WHERE id=NEW.learning_space_id AND center_id=NEW.center_id
)
BEGIN SELECT RAISE(ABORT,'DELIVERY_LEARNING_SPACE_MISMATCH'); END;

CREATE TRIGGER session_primary_syllabus_path_insert
BEFORE INSERT ON sessions
WHEN NEW.primary_syllabus_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM syllabi WHERE id=NEW.primary_syllabus_id AND path_program_id=NEW.path_program_id
)
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;

CREATE TRIGGER session_primary_syllabus_path_update
BEFORE UPDATE OF path_program_id,primary_syllabus_id ON sessions
WHEN NEW.primary_syllabus_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM syllabi WHERE id=NEW.primary_syllabus_id AND path_program_id=NEW.path_program_id
)
BEGIN SELECT RAISE(ABORT,'CATALOG_PATH_MISMATCH'); END;

CREATE TRIGGER session_scheduled_identity_immutable
BEFORE UPDATE OF center_id,path_program_id,learning_space_id,running_class_id,local_date,scheduled_starts_local,scheduled_ends_local,scheduled_starts_at,scheduled_ends_at,time_zone,running_class_version,resolver_version,calendar_provenance_json,delivery_topology,optimal_concurrent_capacity,hard_concurrent_capacity ON sessions
BEGIN SELECT RAISE(ABORT,'SESSION_IDENTITY_IMMUTABLE'); END;

CREATE TRIGGER session_terminal_immutable
BEFORE UPDATE ON sessions
WHEN OLD.status<>'SCHEDULED'
BEGIN SELECT RAISE(ABORT,'SESSION_INVALID_STATE'); END;

CREATE TRIGGER session_delete_guard
BEFORE DELETE ON sessions
BEGIN SELECT RAISE(ABORT,'SESSION_HISTORY_IMMUTABLE'); END;

CREATE TRIGGER session_replacement_lineage_update
BEFORE UPDATE OF replacement_for_session_id ON sessions
WHEN NEW.replacement_for_session_id IS NOT OLD.replacement_for_session_id
BEGIN
  SELECT RAISE(ABORT,'SESSION_REPLACEMENT_CYCLE')
  WHERE NEW.replacement_for_session_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE lineage(id) AS (
      SELECT NEW.replacement_for_session_id
      UNION
      SELECT s.replacement_for_session_id
      FROM sessions s JOIN lineage l ON s.id=l.id
      WHERE s.replacement_for_session_id IS NOT NULL
    )
    SELECT 1 FROM lineage WHERE id=NEW.id
  );
  SELECT RAISE(ABORT,'SESSION_IDENTITY_IMMUTABLE');
END;
