PRAGMA foreign_keys = ON;

CREATE TABLE acquisition_pancake_settings (
  id TEXT PRIMARY KEY NOT NULL CHECK (id='DEFAULT'),
  auto_discover_channels INTEGER NOT NULL CHECK (auto_discover_channels IN (0,1)),
  version INTEGER NOT NULL CHECK (version >= 1)
);

INSERT INTO acquisition_pancake_settings(id,auto_discover_channels,version) VALUES('DEFAULT',1,1);

CREATE TABLE acquisition_pancake_channels (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  provider_page_id TEXT NOT NULL UNIQUE CHECK (length(trim(provider_page_id)) BETWEEN 1 AND 160),
  channel TEXT NOT NULL CHECK (length(channel) BETWEEN 1 AND 40),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  discovered_by TEXT NOT NULL CHECK (discovered_by IN ('MANUAL','PANCAKE_EVENT')),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1)
);

CREATE INDEX idx_acquisition_pancake_channels_channel
  ON acquisition_pancake_channels(channel, enabled, provider_page_id);

CREATE TABLE acquisition_pancake_conversations (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  channel_id TEXT NOT NULL REFERENCES acquisition_pancake_channels(id) ON DELETE RESTRICT,
  external_identity_id TEXT NOT NULL REFERENCES acquisition_external_identities(id) ON DELETE RESTRICT,
  provider_conversation_id TEXT NOT NULL CHECK (length(trim(provider_conversation_id)) BETWEEN 1 AND 320),
  provider_deep_link TEXT CHECK (provider_deep_link IS NULL OR length(provider_deep_link) BETWEEN 1 AND 2048),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(channel_id, provider_conversation_id)
);

CREATE INDEX idx_acquisition_pancake_conversations_identity
  ON acquisition_pancake_conversations(external_identity_id, last_seen_at DESC);

CREATE TRIGGER acquisition_pancake_settings_no_delete
BEFORE DELETE ON acquisition_pancake_settings
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_SETTINGS_DELETE_FORBIDDEN'); END;

CREATE TRIGGER acquisition_pancake_channels_key_immutable
BEFORE UPDATE OF provider_page_id,channel,discovered_by,created_at ON acquisition_pancake_channels
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_CHANNEL_KEY_IMMUTABLE'); END;

CREATE TRIGGER acquisition_pancake_channels_no_delete
BEFORE DELETE ON acquisition_pancake_channels
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_CHANNEL_DELETE_FORBIDDEN'); END;

CREATE TRIGGER acquisition_pancake_conversations_key_immutable
BEFORE UPDATE OF channel_id,external_identity_id,provider_conversation_id,first_seen_at ON acquisition_pancake_conversations
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_CONVERSATION_KEY_IMMUTABLE'); END;

CREATE TRIGGER acquisition_pancake_conversations_no_delete
BEFORE DELETE ON acquisition_pancake_conversations
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_CONVERSATION_DELETE_FORBIDDEN'); END;
