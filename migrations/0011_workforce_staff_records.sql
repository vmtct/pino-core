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

CREATE UNIQUE INDEX idx_workforce_staff_members_email
  ON workforce_staff_members (lower(email)) WHERE email IS NOT NULL AND trim(email) <> '';

CREATE TABLE workforce_staff_documents (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  document_kind TEXT NOT NULL CHECK (document_kind IN ('government_id')),
  side TEXT NOT NULL CHECK (side IN ('front', 'back', 'unspecified')),
  object_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND lower(sha256) = sha256),
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL,
  UNIQUE(staff_member_id, document_kind, side)
);

CREATE INDEX idx_workforce_staff_documents_staff
  ON workforce_staff_documents (staff_member_id, document_kind);
