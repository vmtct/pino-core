-- PAP-674: additive new-duty lifecycle and bounded attempt diagnostics. Legacy instances untouched.
CREATE TABLE workforce_duty_reconcile_attempts (
 id TEXT PRIMARY KEY NOT NULL,
 identity_id TEXT REFERENCES workforce_duty_target_identities(id) ON DELETE RESTRICT,
 definition_key TEXT NOT NULL,
 assignee_key TEXT NOT NULL,
 target_type TEXT NOT NULL,
 target_key TEXT NOT NULL,
 effective_basis TEXT NOT NULL,
 source_event TEXT NOT NULL,
 reconcile_window TEXT,
 reconciliation_state TEXT NOT NULL CHECK (reconciliation_state IN ('RESOLVED','PENDING','AMBIGUOUS','STALE','ERROR_LOCAL')),
 diagnostic TEXT NOT NULL,
 completion_projection TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (completion_projection IN ('UNKNOWN','SATISFIED','NOT_SATISFIED')),
 attempted_at TEXT NOT NULL,
 actor_id TEXT NOT NULL
);
CREATE INDEX idx_workforce_duty_reconcile_attempts_identity ON workforce_duty_reconcile_attempts(identity_id,attempted_at);
CREATE INDEX idx_workforce_duty_reconcile_attempts_window ON workforce_duty_reconcile_attempts(reconcile_window,reconciliation_state);
CREATE TABLE workforce_duty_instance_lifecycle (
 identity_id TEXT PRIMARY KEY NOT NULL REFERENCES workforce_duty_target_identities(id) ON DELETE RESTRICT,
 lifecycle_state TEXT NOT NULL CHECK (lifecycle_state IN ('OPEN','PENDING','INACTIVE','CANCELLED')),
 completion_projection TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (completion_projection IN ('UNKNOWN','SATISFIED','NOT_SATISFIED')),
 last_source_event TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1 CHECK (version>=1)
);
CREATE TRIGGER workforce_duty_instance_lifecycle_version BEFORE UPDATE ON workforce_duty_instance_lifecycle
WHEN NEW.version != OLD.version+1 BEGIN SELECT RAISE(ABORT,'DUTY_LIFECYCLE_VERSION_INVALID'); END;
