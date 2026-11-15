-- PAP-2025 / PAP-2009 / PLT-ACCESS. Empty additive schema only.
-- No default assignment, permission admission, or data backfill.
CREATE TABLE access_founder_manager_bindings (
  founder_user_id TEXT PRIMARY KEY NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  manager_role_id TEXT NOT NULL REFERENCES access_roles(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK(status IN ('active','revoked')),
  revision INTEGER NOT NULL CHECK(revision>=1),
  last_transition_audit_id TEXT UNIQUE,
  revoked_at TEXT,
  CHECK((status='active' AND revoked_at IS NULL)
    OR (status='revoked' AND revoked_at IS NOT NULL AND last_transition_audit_id IS NOT NULL))
);
CREATE TABLE access_founder_manager_binding_permissions (
  founder_user_id TEXT NOT NULL REFERENCES access_founder_manager_bindings(founder_user_id) ON DELETE RESTRICT,
  manager_role_id TEXT NOT NULL REFERENCES access_roles(id) ON DELETE RESTRICT,
  permission_id TEXT NOT NULL REFERENCES access_permissions(id) ON DELETE RESTRICT,
  binding_revision INTEGER NOT NULL CHECK(binding_revision>=1),
  PRIMARY KEY(founder_user_id,manager_role_id,permission_id,binding_revision)
);
