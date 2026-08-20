PRAGMA foreign_keys = ON;

ALTER TABLE workforce_staff_members ADD COLUMN email TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN mobile TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN employment_type TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN department TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN role_label TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN date_of_birth TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN gender TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN government_id TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN government_id_issue_date TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN government_id_issue_place TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN legal_address TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN start_date TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN app_access TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN companion_access INTEGER NOT NULL DEFAULT 0 CHECK (companion_access IN (0, 1));
ALTER TABLE workforce_staff_members ADD COLUMN source_checksum TEXT CHECK (source_checksum IS NULL OR (length(source_checksum) = 64 AND lower(source_checksum) = source_checksum));
ALTER TABLE workforce_staff_members ADD COLUMN source_created_at TEXT;
ALTER TABLE workforce_staff_members ADD COLUMN source_updated_at TEXT;

CREATE UNIQUE INDEX idx_workforce_staff_members_email
  ON workforce_staff_members (lower(email)) WHERE email IS NOT NULL AND trim(email) <> '';

CREATE TABLE workforce_staff_source_values (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id),
  field_kind TEXT NOT NULL CHECK (field_kind IN ('function', 'program', 'unsupported')),
  source_label TEXT NOT NULL,
  source_legacy_id TEXT,
  source_order INTEGER NOT NULL CHECK (source_order >= 0),
  provenance_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(staff_member_id, field_kind, source_order)
);

CREATE TABLE workforce_staff_documents (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id),
  document_kind TEXT NOT NULL CHECK (document_kind IN ('government_id')),
  side TEXT NOT NULL CHECK (side IN ('front', 'back', 'unspecified')),
  object_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND lower(sha256) = sha256),
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  source_created_at TEXT,
  source_updated_at TEXT,
  imported_at TEXT NOT NULL,
  provenance_json TEXT NOT NULL,
  UNIQUE(staff_member_id, document_kind, side)
);

CREATE INDEX idx_workforce_staff_documents_staff
  ON workforce_staff_documents (staff_member_id, document_kind);
