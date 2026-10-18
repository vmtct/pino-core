-- PAP-672: additive local DutyDefinition registry; cross-domain references are soft metadata.
CREATE TABLE workforce_duty_definitions (
  id TEXT PRIMARY KEY NOT NULL,
  definition_key TEXT NOT NULL UNIQUE CHECK (length(trim(definition_key)) BETWEEN 1 AND 160),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  instructions TEXT NOT NULL DEFAULT '',
  handler_key TEXT NOT NULL CHECK (length(trim(handler_key)) BETWEEN 1 AND 120),
  handler_config_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(handler_config_json) AND json_type(handler_config_json)='object'),
  generation_mode TEXT NOT NULL CHECK (generation_mode IN ('MANUAL','AUTOMATIC')),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)),
  soft_context_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(soft_context_json) AND json_type(soft_context_json)='object'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>=1),
  created_by_user_id TEXT NOT NULL,
  updated_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_workforce_duty_definitions_active ON workforce_duty_definitions(active,handler_key);
CREATE TRIGGER workforce_duty_definition_identity_immutable
BEFORE UPDATE OF id,definition_key,created_by_user_id,created_at ON workforce_duty_definitions
BEGIN SELECT RAISE(ABORT,'DUTY_DEFINITION_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER workforce_duty_definition_version_guard
BEFORE UPDATE ON workforce_duty_definitions
WHEN NEW.version != OLD.version + 1
BEGIN SELECT RAISE(ABORT,'DUTY_DEFINITION_VERSION_INVALID'); END;
CREATE TABLE workforce_duty_definition_audit (
  id TEXT PRIMARY KEY NOT NULL,
  definition_id TEXT NOT NULL REFERENCES workforce_duty_definitions(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('CREATE','UPDATE','ENABLE','DISABLE')),
  version INTEGER NOT NULL CHECK (version>=1),
  before_json TEXT,
  after_json TEXT NOT NULL CHECK (json_valid(after_json)),
  occurred_at TEXT NOT NULL,
  UNIQUE(definition_id,version)
);
CREATE TRIGGER workforce_duty_definition_audit_immutable_update BEFORE UPDATE ON workforce_duty_definition_audit BEGIN SELECT RAISE(ABORT,'DUTY_DEFINITION_AUDIT_IMMUTABLE'); END;
CREATE TRIGGER workforce_duty_definition_audit_immutable_delete BEFORE DELETE ON workforce_duty_definition_audit BEGIN SELECT RAISE(ABORT,'DUTY_DEFINITION_AUDIT_IMMUTABLE'); END;
