-- PAP-886: shared module-scoped BO Saved View definitions; no per-user/private views.
-- Schema-only migration, never applied by this DEV PR to staging/production.
PRAGMA foreign_keys=ON;

CREATE TABLE bo_shared_public_views (
  id TEXT PRIMARY KEY NOT NULL,
  organization_key TEXT NOT NULL DEFAULT 'PINO' CHECK(organization_key='PINO'),
  module_key TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  config_json TEXT NOT NULL CHECK(json_valid(config_json) AND length(config_json) <= 32768),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_by_user_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(created_by_user_id) REFERENCES access_users(id),
  FOREIGN KEY(updated_by_user_id) REFERENCES access_users(id)
);

CREATE INDEX idx_bo_shared_public_views_module_order
  ON bo_shared_public_views(organization_key,module_key,ordinal,id);
CREATE UNIQUE INDEX idx_bo_shared_public_views_default_module
  ON bo_shared_public_views(organization_key,module_key) WHERE is_default=1;

CREATE TABLE bo_shared_public_view_audit (
  id TEXT PRIMARY KEY NOT NULL,
  view_id TEXT NOT NULL,
  module_key TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('create','update','rename','delete','reorder')),
  actor_user_id TEXT NOT NULL,
  before_version INTEGER,
  after_version INTEGER,
  event_json TEXT NOT NULL CHECK(json_valid(event_json) AND length(event_json) <= 32768),
  occurred_at TEXT NOT NULL,
  FOREIGN KEY(actor_user_id) REFERENCES access_users(id)
);
CREATE INDEX idx_bo_shared_public_view_audit_view
 ON bo_shared_public_view_audit(view_id,occurred_at DESC);
