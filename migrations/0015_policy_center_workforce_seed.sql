-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE policy_streams (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  domain TEXT NOT NULL CHECK (length(domain) BETWEEN 1 AND 64),
  policy_key TEXT NOT NULL CHECK (length(policy_key) BETWEEN 1 AND 96),
  target_type TEXT NOT NULL CHECK (target_type IN ('GLOBAL', 'CENTER')),
  target_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  CHECK ((target_type = 'GLOBAL' AND target_id IS NULL) OR (target_type = 'CENTER' AND target_id IS NOT NULL))
);

CREATE UNIQUE INDEX idx_policy_stream_logical_identity
  ON policy_streams(domain, policy_key, target_type, COALESCE(target_id, ''));

CREATE TABLE policy_versions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  stream_id TEXT NOT NULL REFERENCES policy_streams(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version >= 1),
  stored_state TEXT NOT NULL CHECK (stored_state IN ('DRAFT', 'PUBLISHED')),
  effective_from TEXT,
  effective_until TEXT,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  change_reason TEXT NOT NULL CHECK (length(trim(change_reason)) BETWEEN 1 AND 1000),
  supersedes_version_id TEXT REFERENCES policy_versions(id) ON DELETE RESTRICT,
  publish_mutation_id TEXT CHECK (publish_mutation_id IS NULL OR (length(publish_mutation_id) = 36 AND lower(publish_mutation_id) = publish_mutation_id AND substr(publish_mutation_id, 15, 1) = '7')),
  CHECK (
    (stored_state = 'DRAFT' AND effective_from IS NULL AND effective_until IS NULL AND publish_mutation_id IS NULL)
    OR
    (stored_state = 'PUBLISHED' AND effective_from IS NOT NULL AND publish_mutation_id IS NOT NULL AND (effective_until IS NULL OR effective_until > effective_from))
  ),
  UNIQUE(stream_id, version),
  UNIQUE(stream_id, effective_from)
);

CREATE UNIQUE INDEX idx_policy_version_one_draft
  ON policy_versions(stream_id) WHERE stored_state = 'DRAFT';
CREATE INDEX idx_policy_version_resolution
  ON policy_versions(stream_id, stored_state, effective_from, effective_until);

CREATE TRIGGER policy_published_version_update_guard
BEFORE UPDATE ON policy_versions
WHEN OLD.stored_state = 'PUBLISHED' AND NOT (
  NEW.id = OLD.id
  AND NEW.stream_id = OLD.stream_id
  AND NEW.version = OLD.version
  AND NEW.stored_state = OLD.stored_state
  AND NEW.effective_from = OLD.effective_from
  AND NEW.payload_json = OLD.payload_json
  AND NEW.created_by_user_id = OLD.created_by_user_id
  AND NEW.created_at = OLD.created_at
  AND NEW.change_reason = OLD.change_reason
  AND NEW.supersedes_version_id IS OLD.supersedes_version_id
  AND NEW.publish_mutation_id = OLD.publish_mutation_id
  AND OLD.effective_until IS NULL
  AND NEW.effective_until IS NOT NULL
  AND NEW.effective_until > OLD.effective_from
)
BEGIN
  SELECT RAISE(ABORT, 'POLICY_PUBLISHED_VERSION_IMMUTABLE');
END;

CREATE TRIGGER policy_published_version_no_delete
BEFORE DELETE ON policy_versions
WHEN OLD.stored_state = 'PUBLISHED'
BEGIN
  SELECT RAISE(ABORT, 'POLICY_PUBLISHED_VERSION_IMMUTABLE');
END;
