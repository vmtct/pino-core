PRAGMA foreign_keys = ON;

CREATE TABLE display_definitions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  display_key TEXT NOT NULL UNIQUE CHECK (length(trim(display_key)) BETWEEN 1 AND 96),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  description TEXT,
  runtime_type TEXT NOT NULL CHECK (length(trim(runtime_type)) BETWEEN 1 AND 96),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('GLOBAL','CENTER')),
  scope_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  orientation TEXT NOT NULL CHECK (orientation IN ('LANDSCAPE','PORTRAIT')),
  target_aspect_ratio TEXT NOT NULL CHECK (target_aspect_ratio IN ('16:9','9:16')),
  definition_version INTEGER NOT NULL CHECK (definition_version >= 1),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','INACTIVE','ARCHIVED')),
  config_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config_json) AND json_type(config_json)='object'),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((scope_type='GLOBAL' AND scope_id IS NULL) OR (scope_type='CENTER' AND scope_id IS NOT NULL)),
  CHECK ((orientation='LANDSCAPE' AND target_aspect_ratio='16:9') OR (orientation='PORTRAIT' AND target_aspect_ratio='9:16'))
);CREATE INDEX idx_display_definitions_scope
  ON display_definitions(status, scope_type, scope_id, sort_order, display_key);

CREATE TABLE display_devices (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  device_key TEXT NOT NULL UNIQUE CHECK (length(trim(device_key)) BETWEEN 1 AND 96),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','INACTIVE','REVOKED')),
  default_display_id TEXT REFERENCES display_definitions(id) ON DELETE RESTRICT,
  last_seen_at TEXT,
  actual_orientation TEXT CHECK (actual_orientation IS NULL OR actual_orientation IN ('LANDSCAPE','PORTRAIT')),
  viewport_width INTEGER CHECK (viewport_width IS NULL OR viewport_width > 0),
  viewport_height INTEGER CHECK (viewport_height IS NULL OR viewport_height > 0),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json) AND json_type(metadata_json)='object'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_display_devices_center
  ON display_devices(center_id, status, display_name);CREATE TABLE display_runtime_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  display_id TEXT NOT NULL REFERENCES display_definitions(id) ON DELETE RESTRICT,
  device_id TEXT REFERENCES display_devices(id) ON DELETE RESTRICT,
  launched_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash)=64),
  effective_scope_type TEXT NOT NULL CHECK (effective_scope_type IN ('GLOBAL','CENTER')),
  effective_scope_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','ENDED','EXPIRED')),
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ended_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((effective_scope_type='GLOBAL' AND effective_scope_id IS NULL) OR (effective_scope_type='CENTER' AND effective_scope_id IS NOT NULL)),
  CHECK (expires_at > started_at)
);

CREATE INDEX idx_display_runtime_sessions_active
  ON display_runtime_sessions(display_id, status, expires_at);
CREATE INDEX idx_display_runtime_sessions_device
  ON display_runtime_sessions(device_id, status, last_seen_at DESC);CREATE TRIGGER display_definition_contract_immutable
BEFORE UPDATE OF display_key,runtime_type,scope_type,scope_id,orientation,target_aspect_ratio,definition_version
ON display_definitions
BEGIN
  SELECT RAISE(ABORT,'DISPLAY_DEFINITION_CONTRACT_IMMUTABLE');
END;

CREATE TRIGGER display_definition_no_delete
BEFORE DELETE ON display_definitions
BEGIN
  SELECT RAISE(ABORT,'DISPLAY_DEFINITION_DELETE_FORBIDDEN');
END;

CREATE TRIGGER display_device_no_delete
BEFORE DELETE ON display_devices
BEGIN
  SELECT RAISE(ABORT,'DISPLAY_DEVICE_DELETE_FORBIDDEN');
END;

CREATE TRIGGER display_runtime_session_no_delete
BEFORE DELETE ON display_runtime_sessions
BEGIN
  SELECT RAISE(ABORT,'DISPLAY_RUNTIME_SESSION_DELETE_FORBIDDEN');
END;
