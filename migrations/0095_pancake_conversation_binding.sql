PRAGMA foreign_keys = ON;

CREATE TABLE acquisition_external_identity_conversations (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  external_identity_id TEXT NOT NULL REFERENCES acquisition_external_identities(id) ON DELETE RESTRICT,
  provider_conversation_id TEXT NOT NULL CHECK (length(trim(provider_conversation_id)) BETWEEN 1 AND 200),
  web_url TEXT CHECK (web_url IS NULL OR (length(web_url) BETWEEN 10 AND 2048 AND web_url LIKE 'https://%')),
  binding_event_id TEXT NOT NULL UNIQUE CHECK (length(binding_event_id)=36 AND lower(binding_event_id)=binding_event_id AND substr(binding_event_id,15,1)='7'),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE(external_identity_id, provider_conversation_id)
);
CREATE INDEX idx_acquisition_external_identity_conversations_identity ON acquisition_external_identity_conversations(external_identity_id,last_seen_at DESC);

CREATE TABLE acquisition_external_identity_parents (
  external_identity_id TEXT PRIMARY KEY NOT NULL REFERENCES acquisition_external_identities(id) ON DELETE RESTRICT,
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  binding_event_id TEXT NOT NULL UNIQUE CHECK (length(binding_event_id)=36 AND lower(binding_event_id)=binding_event_id AND substr(binding_event_id,15,1)='7'),
  bound_at TEXT NOT NULL
);
CREATE INDEX idx_acquisition_external_identity_parents_parent ON acquisition_external_identity_parents(parent_user_id,external_identity_id);

CREATE TRIGGER acquisition_external_identity_conversation_key_immutable
BEFORE UPDATE OF external_identity_id,provider_conversation_id,binding_event_id,first_seen_at ON acquisition_external_identity_conversations
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_CONVERSATION_KEY_IMMUTABLE'); END;
CREATE TRIGGER acquisition_external_identity_conversation_no_delete
BEFORE DELETE ON acquisition_external_identity_conversations
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_CONVERSATION_DELETE_FORBIDDEN'); END;
CREATE TRIGGER acquisition_external_identity_parent_immutable_update
BEFORE UPDATE ON acquisition_external_identity_parents
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_IDENTITY_PARENT_IMMUTABLE'); END;
CREATE TRIGGER acquisition_external_identity_parent_no_delete
BEFORE DELETE ON acquisition_external_identity_parents
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_IDENTITY_PARENT_DELETE_FORBIDDEN'); END;
