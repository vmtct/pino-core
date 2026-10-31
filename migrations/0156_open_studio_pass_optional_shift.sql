-- PAP-1250: zero-shift Open Studio consumption; preserve all existing Pass/event facts and guards.
-- Both parent and audit-child are copied before old tables are retired to respect RESTRICT FKs.
-- D1 transactional migration: never rely on PRAGMA foreign_keys=OFF.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE open_studio_walkin_passes_p1250 (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE CHECK(code LIKE 'PINO-OS-%' AND length(code) BETWEEN 12 AND 30),
  batch_id TEXT NOT NULL REFERENCES open_studio_walkin_pass_batches(id) ON DELETE RESTRICT,
  batch_ordinal INTEGER NOT NULL CHECK(batch_ordinal >= 1),
  status TEXT NOT NULL DEFAULT 'AVAILABLE'
    CHECK(status IN ('AVAILABLE','ASSIGNED','CONSUMED','REVOKED')),
  path_code TEXT CHECK(path_code IN ('AC','LPP','LPA','PH')),
  parent_user_id TEXT REFERENCES parent_users(id) ON DELETE RESTRICT,
  center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  assigned_at TEXT,
  assigned_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  consumed_at TEXT,
  consumed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  student_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
  child_source TEXT CHECK(child_source IN ('LINKED','MANUAL')),
  child_name TEXT CHECK(child_name IS NULL OR length(trim(child_name)) BETWEEN 1 AND 120),
  shift_id TEXT REFERENCES workforce_timekeeping_sessions(id) ON DELETE RESTRICT,
  revoked_at TEXT,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  UNIQUE(batch_id,batch_ordinal),
  CHECK (
    (status='AVAILABLE' AND path_code IS NULL AND parent_user_id IS NULL
      AND center_id IS NULL AND assigned_at IS NULL AND assigned_by_user_id IS NULL
      AND consumed_at IS NULL AND student_id IS NULL AND child_source IS NULL
      AND child_name IS NULL AND revoked_at IS NULL)
    OR
    (status='ASSIGNED' AND path_code IS NOT NULL AND parent_user_id IS NOT NULL
      AND center_id IS NOT NULL AND assigned_at IS NOT NULL AND assigned_by_user_id IS NOT NULL
      AND consumed_at IS NULL AND student_id IS NULL AND child_source IS NULL
      AND child_name IS NULL AND revoked_at IS NULL)
    OR
    (status='CONSUMED' AND path_code IS NOT NULL AND parent_user_id IS NOT NULL
      AND center_id IS NOT NULL AND assigned_at IS NOT NULL AND assigned_by_user_id IS NOT NULL
      AND consumed_at IS NOT NULL AND consumed_by_user_id IS NOT NULL
      AND child_source IS NOT NULL AND child_name IS NOT NULL
      AND ((child_source='LINKED' AND student_id IS NOT NULL)
        OR (child_source='MANUAL' AND student_id IS NULL)) AND revoked_at IS NULL)
    OR
    (status='REVOKED' AND revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL
      AND consumed_at IS NULL AND student_id IS NULL AND child_source IS NULL
      AND child_name IS NULL)
  )
);


CREATE TABLE open_studio_walkin_pass_events_p1250 (
  id TEXT PRIMARY KEY NOT NULL,
  pass_id TEXT REFERENCES open_studio_walkin_passes_p1250(id) ON DELETE RESTRICT,
  batch_id TEXT REFERENCES open_studio_walkin_pass_batches(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK(action IN ('BATCH_CREATED','ASSIGNED','CONSUMED','REVOKED')),
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  parent_user_id TEXT REFERENCES parent_users(id) ON DELETE RESTRICT,
  path_code TEXT CHECK(path_code IN ('AC','LPP','LPA','PH')),
  student_id TEXT REFERENCES student_profiles(id) ON DELETE RESTRICT,
  at TEXT NOT NULL,
  CHECK(pass_id IS NOT NULL OR batch_id IS NOT NULL)
);

INSERT INTO open_studio_walkin_passes_p1250 SELECT * FROM open_studio_walkin_passes;
INSERT INTO open_studio_walkin_pass_events_p1250 SELECT * FROM open_studio_walkin_pass_events;
DROP TABLE open_studio_walkin_pass_events;
DROP TABLE open_studio_walkin_passes;
ALTER TABLE open_studio_walkin_passes_p1250 RENAME TO open_studio_walkin_passes;
ALTER TABLE open_studio_walkin_pass_events_p1250 RENAME TO open_studio_walkin_pass_events;

-- Atomic one-unconsumed-pass-per-Parent admission (concurrency-safe in D1).
CREATE UNIQUE INDEX idx_os_walkin_one_active_parent
  ON open_studio_walkin_passes(parent_user_id) WHERE status='ASSIGNED';
CREATE INDEX idx_os_walkin_status_center ON open_studio_walkin_passes(status,center_id,assigned_at);
CREATE INDEX idx_os_walkin_batch ON open_studio_walkin_passes(batch_id,batch_ordinal);

-- Immutable Pass identity, Path and Parent after assignment.
CREATE TRIGGER os_walkin_pass_identity_stable BEFORE UPDATE ON open_studio_walkin_passes
WHEN NEW.id<>OLD.id OR NEW.code<>OLD.code OR NEW.batch_id<>OLD.batch_id
 OR NEW.batch_ordinal<>OLD.batch_ordinal OR NEW.created_at<>OLD.created_at
 OR (OLD.status<>'AVAILABLE' AND (
   NEW.parent_user_id IS NOT OLD.parent_user_id
   OR NEW.path_code IS NOT OLD.path_code
   OR NEW.center_id IS NOT OLD.center_id
   OR NEW.assigned_at IS NOT OLD.assigned_at
   OR NEW.assigned_by_user_id IS NOT OLD.assigned_by_user_id))
BEGIN SELECT RAISE(ABORT,'OS_PASS_IDENTITY_IMMUTABLE'); END;

CREATE TRIGGER os_walkin_pass_status_transition BEFORE UPDATE OF status ON open_studio_walkin_passes
WHEN NOT (
  (OLD.status='AVAILABLE' AND NEW.status IN ('ASSIGNED','REVOKED'))
  OR (OLD.status='ASSIGNED' AND NEW.status IN ('CONSUMED','REVOKED'))
)
BEGIN SELECT RAISE(ABORT,'OS_PASS_INVALID_TRANSITION'); END;

-- Selection of a linked Student must be backed by the canonical active,
-- effective-dated Parent–Student relationship at the actual consume time.
CREATE TRIGGER os_walkin_linked_student_guard BEFORE UPDATE ON open_studio_walkin_passes
WHEN NEW.status='CONSUMED' AND NEW.child_source='LINKED'
 AND NOT EXISTS (
   SELECT 1 FROM guardian_relationships gr
    JOIN student_profiles s ON s.id=gr.student_id AND s.status='ACTIVE'
   WHERE gr.parent_user_id=NEW.parent_user_id AND gr.student_id=NEW.student_id
     AND gr.status='ACTIVE'
     AND gr.effective_from<=NEW.consumed_at
     AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>NEW.consumed_at)
 )
BEGIN SELECT RAISE(ABORT,'OS_PASS_STUDENT_NOT_LINKED'); END;

CREATE TRIGGER os_walkin_pass_no_delete BEFORE DELETE ON open_studio_walkin_passes
BEGIN SELECT RAISE(ABORT,'OS_PASS_HISTORY_IMMUTABLE'); END;


CREATE INDEX idx_os_walkin_pass_events_pass ON open_studio_walkin_pass_events(pass_id,at);
CREATE TRIGGER os_walkin_pass_event_immutable_update BEFORE UPDATE ON open_studio_walkin_pass_events
BEGIN SELECT RAISE(ABORT,'OS_PASS_AUDIT_IMMUTABLE'); END;
CREATE TRIGGER os_walkin_pass_event_immutable_delete BEFORE DELETE ON open_studio_walkin_pass_events
BEGIN SELECT RAISE(ABORT,'OS_PASS_AUDIT_IMMUTABLE'); END;

PRAGMA defer_foreign_keys = OFF;
