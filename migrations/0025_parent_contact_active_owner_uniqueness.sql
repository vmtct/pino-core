-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

DROP INDEX idx_parent_contact_identifiers_value;

CREATE UNIQUE INDEX idx_parent_contact_identifiers_active_value
  ON parent_contact_identifiers(identifier_type, normalized_value)
  WHERE retired_at IS NULL;
