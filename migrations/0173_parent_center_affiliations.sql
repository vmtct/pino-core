-- PAP-1725 · SCH-PARENTS-GUARDIANS FSG0 delta v2 (Founder 09/11/2026).
-- JIT 0173 after verified Core main 0172 and active PR collision scan.
-- Predecessor: 0172_student_mission_completion_events.sql
-- Predecessor SHA256: 7b60fec579c6547c0753b4a86295e48aa06deb1eb10cdcddb3870f8a92e53317
-- Administrative Center eligibility for a standalone Parent, distinct from
-- Guardian/student enrollment and Open Studio verified-contact proof.
CREATE TABLE parent_center_affiliations (
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),
  source TEXT NOT NULL CHECK(source IN ('BO_STANDALONE_CREATE','AUTHORIZED_TRANSFER')),
  source_reference TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  assigned_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  revoked_at TEXT,
  revoked_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  PRIMARY KEY(parent_user_id,center_id),
  CHECK((status='ACTIVE' AND revoked_at IS NULL AND revoked_by_user_id IS NULL)
        OR (status='REVOKED' AND revoked_at IS NOT NULL))
);
CREATE INDEX idx_parent_center_affiliations_active_center
  ON parent_center_affiliations(center_id,parent_user_id) WHERE status='ACTIVE';
