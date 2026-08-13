PRAGMA foreign_keys = ON;

CREATE TABLE legacy_id_mappings (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  source_system TEXT NOT NULL CHECK (length(source_system) BETWEEN 1 AND 64),
  source_scope TEXT NOT NULL CHECK (length(source_scope) BETWEEN 1 AND 255),
  legacy_id TEXT NOT NULL CHECK (length(legacy_id) BETWEEN 1 AND 255),
  entity_kind TEXT NOT NULL CHECK (length(entity_kind) BETWEEN 1 AND 64),
  canonical_id TEXT NOT NULL CHECK (length(canonical_id) = 36),
  created_at TEXT NOT NULL,
  created_by TEXT CHECK (created_by IS NULL OR length(created_by) = 36),
  metadata_json TEXT CHECK (metadata_json IS NULL OR json_valid(metadata_json)),
  UNIQUE (source_system, source_scope, legacy_id),
  UNIQUE (source_system, source_scope, entity_kind, canonical_id)
);

CREATE INDEX idx_legacy_id_mappings_canonical_id
  ON legacy_id_mappings (canonical_id);

CREATE TRIGGER legacy_id_mappings_immutable_update
BEFORE UPDATE ON legacy_id_mappings
BEGIN
  SELECT RAISE(ABORT, 'legacy_id_mappings rows are immutable');
END;

CREATE TRIGGER legacy_id_mappings_immutable_delete
BEFORE DELETE ON legacy_id_mappings
BEGIN
  SELECT RAISE(ABORT, 'legacy_id_mappings rows are immutable');
END;

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  occurred_at TEXT NOT NULL,
  request_id TEXT NOT NULL CHECK (length(request_id) = 36),
  actor_type TEXT NOT NULL CHECK (length(actor_type) BETWEEN 1 AND 64),
  actor_id TEXT CHECK (actor_id IS NULL OR length(actor_id) = 36),
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 128),
  subject_type TEXT NOT NULL CHECK (length(subject_type) BETWEEN 1 AND 64),
  subject_id TEXT CHECK (subject_id IS NULL OR length(subject_id) = 36),
  outcome TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'denied')),
  environment TEXT NOT NULL CHECK (environment IN ('development', 'staging', 'production')),
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
);

CREATE INDEX idx_audit_events_subject
  ON audit_events (subject_type, subject_id, occurred_at);

CREATE INDEX idx_audit_events_actor
  ON audit_events (actor_type, actor_id, occurred_at);

CREATE INDEX idx_audit_events_request_id
  ON audit_events (request_id);

CREATE INDEX idx_audit_events_occurred_at
  ON audit_events (occurred_at);

CREATE TRIGGER audit_events_immutable_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events rows are append-only');
END;

CREATE TRIGGER audit_events_immutable_delete
BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events rows are append-only');
END;

