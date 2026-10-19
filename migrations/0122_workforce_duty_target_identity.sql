-- PAP-675: additive soft target identity; legacy SPACE / SHIFT_SPACE remains untouched.
CREATE TABLE workforce_duty_target_identities (
  id TEXT PRIMARY KEY NOT NULL,
  duty_instance_id TEXT UNIQUE,
  definition_key TEXT NOT NULL CHECK (length(trim(definition_key)) BETWEEN 1 AND 160),
  assignee_key TEXT NOT NULL CHECK (length(trim(assignee_key)) BETWEEN 1 AND 160),
  target_type TEXT NOT NULL CHECK (target_type IN ('SPACE','SHIFT_SPACE','SHIFT','RUNNING_CLASS','SESSION','MANUAL')),
  target_ref TEXT,
  target_key TEXT NOT NULL CHECK (length(trim(target_key)) BETWEEN 1 AND 240),
  effective_basis TEXT NOT NULL CHECK (length(trim(effective_basis)) BETWEEN 1 AND 160),
  center_ref TEXT,
  work_date TEXT,
  context_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(context_json) AND json_type(context_json)='object'),
  reconciliation_state TEXT NOT NULL DEFAULT 'PENDING' CHECK (reconciliation_state IN ('RESOLVED','PENDING','AMBIGUOUS','STALE','ERROR_LOCAL')),
  diagnostic TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>=1),
  created_by_user_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(definition_key,assignee_key,target_type,target_key,effective_basis),
  CHECK (target_ref IS NULL OR length(trim(target_ref)) BETWEEN 1 AND 240),
  CHECK (work_date IS NULL OR work_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
CREATE INDEX idx_workforce_duty_target_identity_reconcile ON workforce_duty_target_identities(reconciliation_state,target_type,work_date);
CREATE TRIGGER workforce_duty_target_identity_immutable
BEFORE UPDATE OF id,duty_instance_id,definition_key,assignee_key,target_type,target_key,effective_basis,created_by_user_id,created_at
ON workforce_duty_target_identities
BEGIN SELECT RAISE(ABORT,'DUTY_TARGET_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER workforce_duty_target_identity_version
BEFORE UPDATE ON workforce_duty_target_identities
WHEN NEW.version != OLD.version + 1
BEGIN SELECT RAISE(ABORT,'DUTY_TARGET_VERSION_INVALID'); END;
