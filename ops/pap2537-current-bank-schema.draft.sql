-- PAP-2537 / PAP-2538 MIG-TBD. LOCAL SQL REHEARSAL ONLY.
-- No ordinal allocated. Never run this draft against a shared or live database.
CREATE TABLE workforce_staff_bank_profile_versions (
  staff_member_id TEXT NOT NULL REFERENCES workforce_staff_members(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK (version > 0 AND version <= 9007199254740991),
  source_registration_id TEXT NOT NULL REFERENCES workforce_staff_registration_requests(id) ON DELETE RESTRICT,
  source_center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  source_registration_version INTEGER NOT NULL CHECK (source_registration_version > 0 AND source_registration_version <= 9007199254740991),
  ciphertext TEXT NOT NULL CHECK (length(ciphertext) BETWEEN 33 AND 8192),
  key_version INTEGER NOT NULL CHECK (key_version = 1),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  PRIMARY KEY (staff_member_id, version)
);
CREATE TRIGGER staff_bank_profile_version_insert_guard
BEFORE INSERT ON workforce_staff_bank_profile_versions
BEGIN
  SELECT CASE WHEN NEW.version <> COALESCE(
    (SELECT MAX(version) FROM workforce_staff_bank_profile_versions WHERE staff_member_id=NEW.staff_member_id), 0
  ) + 1 THEN RAISE(ABORT, 'STAFF_BANK_VERSION_CONFLICT') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM workforce_staff_registration_requests r
    WHERE r.id=NEW.source_registration_id AND r.approved_staff_member_id=NEW.staff_member_id
      AND r.selected_center_id=NEW.source_center_id AND r.status='APPROVED'
      AND r.version=NEW.source_registration_version
  ) THEN RAISE(ABORT, 'STAFF_BANK_SOURCE_CONFLICT') END;
  SELECT CASE WHEN NEW.version=1 AND (
    SELECT COUNT(*) FROM workforce_staff_registration_requests r
    WHERE r.approved_staff_member_id=NEW.staff_member_id
      AND r.selected_center_id=NEW.source_center_id AND r.status='APPROVED'
  ) <> 1 THEN RAISE(ABORT, 'STAFF_BANK_SOURCE_AMBIGUOUS') END;
  SELECT CASE WHEN NEW.version>1 AND NOT EXISTS (
    SELECT 1 FROM workforce_staff_bank_profile_versions p WHERE p.staff_member_id=NEW.staff_member_id
      AND p.version=NEW.version-1 AND p.source_registration_id=NEW.source_registration_id
      AND p.source_center_id=NEW.source_center_id AND p.source_registration_version=NEW.source_registration_version
  ) THEN RAISE(ABORT, 'STAFF_BANK_PROVENANCE_CONFLICT') END;
END;
CREATE TRIGGER staff_bank_profile_version_immutable_update
BEFORE UPDATE ON workforce_staff_bank_profile_versions BEGIN
  SELECT RAISE(ABORT, 'STAFF_BANK_VERSION_IMMUTABLE');
END;
CREATE TRIGGER staff_bank_profile_version_immutable_delete
BEFORE DELETE ON workforce_staff_bank_profile_versions BEGIN
  SELECT RAISE(ABORT, 'STAFF_BANK_VERSION_IMMUTABLE');
END;
