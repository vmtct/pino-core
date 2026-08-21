-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE access_users (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  staff_member_id TEXT CHECK (staff_member_id IS NULL OR (length(staff_member_id) = 36 AND lower(staff_member_id) = staff_member_id AND substr(staff_member_id, 15, 1) = '7')),
  status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  suspended_at TEXT,
  suspension_reason TEXT
);

CREATE UNIQUE INDEX idx_access_users_staff_member
  ON access_users (staff_member_id)
  WHERE staff_member_id IS NOT NULL;

CREATE TABLE access_user_external_identities (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK (provider IN ('cloudflare_access')),
  provider_subject TEXT,
  normalized_email TEXT NOT NULL CHECK (length(normalized_email) BETWEEN 3 AND 320 AND normalized_email = lower(normalized_email)),
  created_at TEXT NOT NULL,
  bound_at TEXT,
  CHECK (provider_subject IS NULL OR length(provider_subject) BETWEEN 1 AND 255)
);

CREATE UNIQUE INDEX idx_access_external_identity_subject
  ON access_user_external_identities (provider, provider_subject)
  WHERE provider_subject IS NOT NULL;

CREATE UNIQUE INDEX idx_access_external_identity_email
  ON access_user_external_identities (provider, normalized_email);

CREATE TABLE access_roles (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  role_key TEXT NOT NULL UNIQUE CHECK (length(role_key) BETWEEN 1 AND 96),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  role_type TEXT NOT NULL CHECK (role_type IN ('system', 'custom')),
  status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  description TEXT CHECK (description IS NULL OR length(description) <= 1000),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE access_permissions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  permission_key TEXT NOT NULL UNIQUE CHECK (length(permission_key) BETWEEN 3 AND 128),
  domain TEXT NOT NULL CHECK (length(domain) BETWEEN 1 AND 64),
  display_label TEXT NOT NULL CHECK (length(trim(display_label)) BETWEEN 1 AND 160),
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 1000),
  access_kind TEXT NOT NULL CHECK (access_kind IN ('read', 'mutation')),
  surface_applicability TEXT NOT NULL CHECK (surface_applicability IN ('TOS', 'BO', 'BOTH')),
  allowed_scopes_json TEXT NOT NULL CHECK (json_valid(allowed_scopes_json)),
  contextual_policy TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE access_role_permissions (
  role_id TEXT NOT NULL REFERENCES access_roles(id) ON DELETE RESTRICT,
  permission_id TEXT NOT NULL REFERENCES access_permissions(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE access_role_assignments (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  role_id TEXT NOT NULL REFERENCES access_roles(id) ON DELETE RESTRICT,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('GLOBAL', 'CENTER', 'PATH', 'RUNNING_CLASS')),
  scope_id TEXT,
  effective_from TEXT NOT NULL,
  effective_until TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  removed_at TEXT,
  removed_by_user_id TEXT REFERENCES access_users(id) ON DELETE RESTRICT,
  CHECK ((scope_type = 'GLOBAL' AND scope_id IS NULL) OR (scope_type <> 'GLOBAL' AND scope_id IS NOT NULL AND length(scope_id) = 36 AND lower(scope_id) = scope_id AND substr(scope_id, 15, 1) = '7')),
  CHECK (effective_until IS NULL OR effective_until > effective_from)
);

CREATE UNIQUE INDEX idx_access_role_assignments_active_unique
  ON access_role_assignments (user_id, role_id, scope_type, COALESCE(scope_id, ''))
  WHERE status = 'active';

CREATE INDEX idx_access_role_assignments_user_effective
  ON access_role_assignments (user_id, status, effective_from, effective_until);

CREATE INDEX idx_access_role_assignments_role
  ON access_role_assignments (role_id, status);

CREATE INDEX idx_access_role_permissions_permission
  ON access_role_permissions (permission_id, role_id);

CREATE TABLE access_bootstrap_state (
  bootstrap_key TEXT PRIMARY KEY NOT NULL CHECK (bootstrap_key = 'founder-v1'),
  completed_at TEXT NOT NULL,
  founder_user_id TEXT NOT NULL UNIQUE REFERENCES access_users(id) ON DELETE RESTRICT,
  founder_role_id TEXT NOT NULL UNIQUE REFERENCES access_roles(id) ON DELETE RESTRICT,
  normalized_email TEXT NOT NULL CHECK (normalized_email = lower(normalized_email))
);

CREATE TRIGGER access_founder_role_protected_update
BEFORE UPDATE ON access_roles
WHEN OLD.role_key = 'founder' AND (
  NEW.role_key <> OLD.role_key OR
  NEW.display_name <> OLD.display_name OR
  NEW.role_type <> OLD.role_type OR
  NEW.status <> OLD.status
)
BEGIN
  SELECT RAISE(ABORT, 'founder role is protected');
END;

CREATE TRIGGER access_founder_role_protected_delete
BEFORE DELETE ON access_roles
WHEN OLD.role_key = 'founder'
BEGIN
  SELECT RAISE(ABORT, 'founder role is protected');
END;

CREATE TRIGGER access_founder_assignment_contract_insert
BEFORE INSERT ON access_role_assignments
WHEN EXISTS (SELECT 1 FROM access_roles r WHERE r.id = NEW.role_id AND r.role_key = 'founder')
  AND (NEW.scope_type <> 'GLOBAL' OR NEW.scope_id IS NOT NULL OR NEW.effective_until IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'founder assignments must be permanent GLOBAL assignments');
END;

CREATE TRIGGER access_founder_assignment_contract_update
BEFORE UPDATE OF user_id, role_id, scope_type, scope_id, effective_from, effective_until ON access_role_assignments
WHEN EXISTS (SELECT 1 FROM access_roles r WHERE r.id = OLD.role_id AND r.role_key = 'founder')
  OR EXISTS (SELECT 1 FROM access_roles r WHERE r.id = NEW.role_id AND r.role_key = 'founder')
BEGIN
  SELECT RAISE(ABORT, 'founder assignment contract is protected');
END;

CREATE TRIGGER access_last_founder_assignment_remove_guard
BEFORE UPDATE OF status ON access_role_assignments
WHEN OLD.status = 'active'
  AND NEW.status <> 'active'
  AND OLD.scope_type = 'GLOBAL'
  AND OLD.scope_id IS NULL
  AND unixepoch(OLD.effective_from) <= unixepoch('now')
  AND OLD.effective_until IS NULL
  AND EXISTS (
    SELECT 1
    FROM access_roles r
    JOIN access_users u ON u.id = OLD.user_id
    WHERE r.id = OLD.role_id AND r.role_key = 'founder' AND u.status = 'active'
  )
  AND (
    SELECT COUNT(DISTINCT a.user_id)
    FROM access_role_assignments a
    JOIN access_roles r ON r.id = a.role_id
    JOIN access_users u ON u.id = a.user_id
    WHERE r.role_key = 'founder'
      AND a.status = 'active'
      AND a.scope_type = 'GLOBAL'
      AND a.scope_id IS NULL
      AND a.effective_until IS NULL
      AND u.status = 'active'
      AND unixepoch(a.effective_from) <= unixepoch('now')
  ) <= 1
BEGIN
  SELECT RAISE(ABORT, 'last active founder assignment is protected');
END;

CREATE TRIGGER access_last_founder_user_status_guard
BEFORE UPDATE OF status ON access_users
WHEN OLD.status = 'active'
  AND NEW.status <> 'active'
  AND EXISTS (
    SELECT 1 FROM access_role_assignments a
    JOIN access_roles r ON r.id = a.role_id
    WHERE a.user_id = OLD.id
      AND a.status = 'active'
      AND a.scope_type = 'GLOBAL'
      AND a.scope_id IS NULL
      AND a.effective_until IS NULL
      AND r.role_key = 'founder'
      AND unixepoch(a.effective_from) <= unixepoch('now')
  )
  AND (
    SELECT COUNT(DISTINCT a.user_id)
    FROM access_role_assignments a
    JOIN access_roles r ON r.id = a.role_id
    JOIN access_users u ON u.id = a.user_id
    WHERE r.role_key = 'founder'
      AND a.status = 'active'
      AND a.scope_type = 'GLOBAL'
      AND a.scope_id IS NULL
      AND a.effective_until IS NULL
      AND u.status = 'active'
      AND unixepoch(a.effective_from) <= unixepoch('now')
  ) <= 1
BEGIN
  SELECT RAISE(ABORT, 'last active founder user is protected');
END;

CREATE TRIGGER access_founder_assignment_delete_guard
BEFORE DELETE ON access_role_assignments
WHEN EXISTS (SELECT 1 FROM access_roles r WHERE r.id = OLD.role_id AND r.role_key = 'founder')
BEGIN
  SELECT RAISE(ABORT, 'founder assignments are not destructively deleted');
END;
