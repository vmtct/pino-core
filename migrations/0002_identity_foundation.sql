PRAGMA foreign_keys = ON;

CREATE TABLE parents (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE students (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  date_of_birth TEXT NOT NULL CHECK (date_of_birth GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_students_date_of_birth ON students (date_of_birth);

CREATE TABLE parent_contact_identifiers (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('phone', 'email')),
  normalized_value TEXT NOT NULL CHECK (length(normalized_value) BETWEEN 3 AND 320),
  display_value TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE (parent_id, kind, normalized_value)
);

CREATE INDEX idx_parent_contacts_lookup
  ON parent_contact_identifiers (kind, normalized_value, revoked_at);

CREATE UNIQUE INDEX idx_parent_contacts_one_active_primary
  ON parent_contact_identifiers (parent_id, kind)
  WHERE is_primary = 1 AND revoked_at IS NULL;

CREATE TABLE guardian_relationships (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  relationship_kind TEXT NOT NULL CHECK (relationship_kind IN ('mother', 'father', 'legal_guardian', 'other')),
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  revocation_reason TEXT
);

CREATE UNIQUE INDEX idx_guardian_relationships_active_pair
  ON guardian_relationships (parent_id, student_id)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_guardian_relationships_active_student
  ON guardian_relationships (student_id, parent_id)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_guardian_relationships_active_parent
  ON guardian_relationships (parent_id, student_id)
  WHERE revoked_at IS NULL;

CREATE TABLE lead_public_registrations (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  source_channel TEXT NOT NULL DEFAULT 'open_studio_public' CHECK (source_channel = 'open_studio_public'),
  contact_name TEXT NOT NULL CHECK (length(trim(contact_name)) BETWEEN 1 AND 200),
  contact_phone TEXT,
  contact_phone_normalized TEXT,
  contact_email TEXT,
  contact_email_normalized TEXT,
  child_name TEXT NOT NULL CHECK (length(trim(child_name)) BETWEEN 1 AND 200),
  child_date_of_birth TEXT CHECK (child_date_of_birth IS NULL OR child_date_of_birth GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'promoted')),
  promotion_claim_id TEXT UNIQUE CHECK (promotion_claim_id IS NULL OR (length(promotion_claim_id) = 36 AND substr(promotion_claim_id, 15, 1) = '7')),
  submitted_at TEXT NOT NULL,
  promoted_at TEXT
);

CREATE INDEX idx_public_registrations_status_submitted
  ON lead_public_registrations (status, submitted_at);

CREATE TABLE identity_promotions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  public_registration_id TEXT NOT NULL UNIQUE REFERENCES lead_public_registrations(id) ON DELETE RESTRICT,
  parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  guardian_relationship_id TEXT NOT NULL REFERENCES guardian_relationships(id) ON DELETE RESTRICT,
  parent_resolution TEXT NOT NULL CHECK (parent_resolution IN ('created', 'reused')),
  student_resolution TEXT NOT NULL CHECK (student_resolution IN ('created', 'reused')),
  evidence_reference TEXT NOT NULL CHECK (length(evidence_reference) BETWEEN 1 AND 255),
  evidence_type TEXT NOT NULL CHECK (length(evidence_type) BETWEEN 1 AND 64),
  evidence_provenance TEXT NOT NULL CHECK (length(evidence_provenance) BETWEEN 1 AND 128),
  evidence_occurred_at TEXT NOT NULL,
  promoted_at TEXT NOT NULL
);

CREATE INDEX idx_identity_promotions_parent ON identity_promotions (parent_id);
CREATE INDEX idx_identity_promotions_student ON identity_promotions (student_id);

CREATE TRIGGER identity_promotions_require_claim
BEFORE INSERT ON identity_promotions
WHEN NOT EXISTS (
  SELECT 1 FROM lead_public_registrations
  WHERE id = NEW.public_registration_id
    AND status = 'submitted'
    AND promotion_claim_id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'registration is not claimed for this promotion');
END;

CREATE TRIGGER identity_promotions_immutable_update
BEFORE UPDATE ON identity_promotions
BEGIN
  SELECT RAISE(ABORT, 'identity_promotions rows are immutable');
END;

CREATE TRIGGER identity_promotions_immutable_delete
BEFORE DELETE ON identity_promotions
BEGIN
  SELECT RAISE(ABORT, 'identity_promotions rows are immutable');
END;

CREATE TABLE parent_auth_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64 AND lower(token_hash) = token_hash),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  revocation_reason TEXT,
  created_request_id TEXT NOT NULL CHECK (length(created_request_id) = 36),
  revoked_request_id TEXT CHECK (revoked_request_id IS NULL OR length(revoked_request_id) = 36)
);

CREATE INDEX idx_parent_auth_sessions_parent_expiry
  ON parent_auth_sessions (parent_id, expires_at);

CREATE INDEX idx_parent_auth_sessions_active_hash
  ON parent_auth_sessions (token_hash, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE student_trials (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  student_id TEXT NOT NULL UNIQUE REFERENCES students(id) ON DELETE RESTRICT,
  activated_at TEXT NOT NULL,
  starts_on TEXT NOT NULL CHECK (starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  ends_on TEXT NOT NULL CHECK (ends_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND ends_on > starts_on),
  evidence_reference TEXT NOT NULL UNIQUE CHECK (length(evidence_reference) BETWEEN 1 AND 255),
  evidence_type TEXT NOT NULL CHECK (length(evidence_type) BETWEEN 1 AND 64),
  evidence_provenance TEXT NOT NULL CHECK (length(evidence_provenance) BETWEEN 1 AND 128),
  evidence_occurred_at TEXT NOT NULL,
  created_request_id TEXT NOT NULL CHECK (length(created_request_id) = 36)
);

CREATE TRIGGER student_trials_immutable_update
BEFORE UPDATE ON student_trials
BEGIN
  SELECT RAISE(ABORT, 'student_trials rows are immutable');
END;

CREATE TRIGGER student_trials_immutable_delete
BEFORE DELETE ON student_trials
BEGIN
  SELECT RAISE(ABORT, 'student_trials rows are immutable');
END;

