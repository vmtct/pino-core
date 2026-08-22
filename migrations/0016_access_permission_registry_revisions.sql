-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE access_permission_registry_revisions (
  registry_revision TEXT PRIMARY KEY NOT NULL CHECK (length(registry_revision) = 64),
  source_definition_count INTEGER NOT NULL CHECK (source_definition_count >= 0),
  previous_persisted_count INTEGER NOT NULL CHECK (previous_persisted_count >= 0),
  new_persisted_count INTEGER NOT NULL CHECK (new_persisted_count >= previous_persisted_count),
  added_keys_json TEXT NOT NULL CHECK (json_valid(added_keys_json) AND json_type(added_keys_json) = 'array'),
  reconciled_at TEXT NOT NULL,
  reconciled_request_id TEXT NOT NULL CHECK (length(reconciled_request_id) = 36)
);

CREATE UNIQUE INDEX idx_access_permission_registry_revision_request
  ON access_permission_registry_revisions (reconciled_request_id);

CREATE TRIGGER access_permission_registry_revision_immutable_update
BEFORE UPDATE ON access_permission_registry_revisions
BEGIN
  SELECT RAISE(ABORT, 'access permission registry revision claims are immutable');
END;

CREATE TRIGGER access_permission_registry_revision_immutable_delete
BEFORE DELETE ON access_permission_registry_revisions
BEGIN
  SELECT RAISE(ABORT, 'access permission registry revision claims are immutable');
END;
