-- PAP-1020: schema-only Center affiliation for Learners before class placement.
CREATE TABLE student_center_affiliations (
  student_profile_id TEXT PRIMARY KEY NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  source TEXT NOT NULL CHECK(source IN ('FOUNDER_LEGACY','INTAKE','AUTHORIZED_TRANSFER')),
  source_reference TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  assigned_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);
CREATE INDEX idx_student_center_affiliations_center_student ON student_center_affiliations(center_id,student_profile_id);
