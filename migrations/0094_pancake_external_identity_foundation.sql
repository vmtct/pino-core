PRAGMA foreign_keys = ON;

CREATE TABLE acquisition_external_identities (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  provider TEXT NOT NULL CHECK (provider='PANCAKE'),
  provider_page_id TEXT NOT NULL CHECK (length(trim(provider_page_id)) BETWEEN 1 AND 160),
  provider_customer_id TEXT NOT NULL CHECK (length(trim(provider_customer_id)) BETWEEN 1 AND 160),
  channel TEXT NOT NULL CHECK (length(channel) BETWEEN 1 AND 40),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE(provider, provider_page_id, provider_customer_id, channel)
);

CREATE INDEX idx_acquisition_external_identity_customer
  ON acquisition_external_identities(provider, provider_page_id, provider_customer_id);

CREATE TABLE acquisition_external_identity_media (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  external_identity_id TEXT NOT NULL REFERENCES acquisition_external_identities(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('PHONE','EMAIL')),
  normalized_value TEXT NOT NULL CHECK (length(normalized_value) BETWEEN 3 AND 320),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE(external_identity_id, kind, normalized_value)
);

CREATE INDEX idx_acquisition_external_identity_media_lookup
  ON acquisition_external_identity_media(kind, normalized_value, last_seen_at DESC);

CREATE TABLE acquisition_external_identity_leads (
  external_identity_id TEXT PRIMARY KEY NOT NULL REFERENCES acquisition_external_identities(id) ON DELETE RESTRICT,
  lead_id TEXT NOT NULL REFERENCES acquisition_leads(id) ON DELETE RESTRICT,
  binding_event_id TEXT NOT NULL UNIQUE CHECK (length(binding_event_id)=36 AND lower(binding_event_id)=binding_event_id AND substr(binding_event_id,15,1)='7'),
  bound_at TEXT NOT NULL
);

CREATE INDEX idx_acquisition_external_identity_leads_lead
  ON acquisition_external_identity_leads(lead_id, external_identity_id);

CREATE TRIGGER acquisition_external_identities_key_immutable
BEFORE UPDATE OF provider,provider_page_id,provider_customer_id,channel ON acquisition_external_identities
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_IDENTITY_KEY_IMMUTABLE'); END;

CREATE TRIGGER acquisition_external_identities_no_delete
BEFORE DELETE ON acquisition_external_identities
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_IDENTITY_DELETE_FORBIDDEN'); END;

CREATE TRIGGER acquisition_external_identity_media_key_immutable
BEFORE UPDATE OF external_identity_id,kind,normalized_value ON acquisition_external_identity_media
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_IDENTITY_MEDIA_KEY_IMMUTABLE'); END;

CREATE TRIGGER acquisition_external_identity_media_no_delete
BEFORE DELETE ON acquisition_external_identity_media
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_IDENTITY_MEDIA_DELETE_FORBIDDEN'); END;

CREATE TRIGGER acquisition_external_identity_leads_immutable_update
BEFORE UPDATE ON acquisition_external_identity_leads
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_IDENTITY_LEAD_IMMUTABLE'); END;

CREATE TRIGGER acquisition_external_identity_leads_no_delete
BEFORE DELETE ON acquisition_external_identity_leads
BEGIN SELECT RAISE(ABORT,'ACQUISITION_EXTERNAL_IDENTITY_LEAD_DELETE_FORBIDDEN'); END;
