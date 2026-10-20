-- PAP-664 (reserved 0125; do not deploy ahead of reserved PAP-814 0124).
-- Immutable TV config revisions and one compare-and-swap active pointer per scope and kind.
-- DEFAULT is platform fallback. CENTER:<canonical-id> overrides it when published.
CREATE TABLE pinoria_tv_config_heads (
  scope_key TEXT NOT NULL,
  config_kind TEXT NOT NULL CHECK (config_kind IN ('SPATIAL','SOCIAL_DIALOGUE','PROJECTION_POLICY')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  active_version_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(scope_key,config_kind),
  CHECK(scope_key = 'DEFAULT' OR substr(scope_key,1,7)='CENTER:')
);
CREATE TABLE pinoria_tv_config_versions (
  id TEXT PRIMARY KEY NOT NULL,
  scope_key TEXT NOT NULL,
  config_kind TEXT NOT NULL CHECK (config_kind IN ('SPATIAL','SOCIAL_DIALOGUE','PROJECTION_POLICY')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(scope_key,config_kind,revision),
  FOREIGN KEY(scope_key,config_kind) REFERENCES pinoria_tv_config_heads(scope_key,config_kind) ON DELETE RESTRICT
);
CREATE INDEX idx_pinoria_tv_config_version_scope ON pinoria_tv_config_versions(scope_key,config_kind,revision DESC);
CREATE TRIGGER pinoria_tv_config_versions_immutable
BEFORE UPDATE ON pinoria_tv_config_versions
BEGIN SELECT RAISE(ABORT,'TV_CONFIG_VERSION_IMMUTABLE'); END;
CREATE TRIGGER pinoria_tv_config_versions_no_delete
BEFORE DELETE ON pinoria_tv_config_versions
BEGIN SELECT RAISE(ABORT,'TV_CONFIG_VERSION_DELETE_FORBIDDEN'); END;
CREATE TRIGGER pinoria_tv_config_pointer_valid
BEFORE UPDATE OF active_version_id ON pinoria_tv_config_heads
WHEN NEW.active_version_id IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM pinoria_tv_config_versions v
 WHERE v.id=NEW.active_version_id AND v.scope_key=NEW.scope_key AND v.config_kind=NEW.config_kind
)
BEGIN SELECT RAISE(ABORT,'TV_CONFIG_POINTER_SCOPE_INVALID'); END;
-- Fail-closed CAS witness: D1 batch aborts if the preceding write affected no row.
-- The service inserts 'PASS' iff SQLite changes()=1, then deletes the witness in the same batch.
CREATE TABLE pinoria_tv_config_cas_witness (
  value TEXT NOT NULL CHECK(value='PASS')
);
