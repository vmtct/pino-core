-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

CREATE TABLE acquisition_leads_v100 (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  contact_type TEXT NOT NULL CHECK (contact_type IN ('PHONE','EXTERNAL_IDENTITY')),
  normalized_contact_value TEXT NOT NULL CHECK (
    (contact_type='PHONE'
      AND length(normalized_contact_value)=10
      AND substr(normalized_contact_value,1,1)='0'
      AND normalized_contact_value NOT GLOB '*[^0-9]*')
    OR
    (contact_type='EXTERNAL_IDENTITY'
      AND length(normalized_contact_value)=36
      AND lower(normalized_contact_value)=normalized_contact_value
      AND substr(normalized_contact_value,15,1)='7')
  ),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE','ARCHIVED')),
  archived_at TEXT,
  archive_reason TEXT CHECK (archive_reason IS NULL OR length(trim(archive_reason)) BETWEEN 1 AND 240),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK (
    (status='ACTIVE' AND archived_at IS NULL AND archive_reason IS NULL)
    OR (status='ARCHIVED' AND archived_at IS NOT NULL AND archive_reason IS NOT NULL)
  ),
  UNIQUE(contact_type, normalized_contact_value)
);

INSERT INTO acquisition_leads_v100
SELECT id,contact_type,normalized_contact_value,status,archived_at,archive_reason,created_at,updated_at,version
FROM acquisition_leads;

DROP TABLE acquisition_leads;
ALTER TABLE acquisition_leads_v100 RENAME TO acquisition_leads;

CREATE TRIGGER acquisition_leads_no_delete
BEFORE DELETE ON acquisition_leads
BEGIN SELECT RAISE(ABORT,'ACQUISITION_LEAD_DELETE_FORBIDDEN'); END;

CREATE TABLE acquisition_intents_v100 (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  lead_id TEXT NOT NULL REFERENCES acquisition_leads(id) ON DELETE RESTRICT,
  source_brand TEXT NOT NULL CHECK (source_brand IN ('PINO_HOUSE','TOPPI')),
  source_surface TEXT NOT NULL CHECK (source_surface IN ('PINO_HOUSE_WEB','TOPPI_WEB','STAFF','PANCAKE')),
  intent_kind TEXT NOT NULL CHECK (intent_kind IN ('OPEN_STUDIO','PROGRAM_INTEREST','GENERAL_INQUIRY')),
  child_age INTEGER CHECK (child_age IS NULL OR child_age BETWEEN 2 AND 17),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json) AND length(provenance_json) <= 4096),
  status TEXT NOT NULL CHECK (status IN ('SUBMITTED','CONTACTED','CONTACT_VERIFIED','CLOSED')),
  verification_method TEXT CHECK (verification_method IS NULL OR verification_method='ZALO_MANUAL'),
  contacted_at TEXT,
  verified_at TEXT,
  closed_at TEXT,
  close_reason TEXT CHECK (close_reason IS NULL OR length(trim(close_reason)) BETWEEN 1 AND 240),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK (
    (source_brand='PINO_HOUSE' AND source_surface IN ('PINO_HOUSE_WEB','STAFF','PANCAKE'))
    OR (source_brand='TOPPI' AND source_surface IN ('TOPPI_WEB','STAFF','PANCAKE'))
  ),
  CHECK (status <> 'CONTACTED' OR contacted_at IS NOT NULL),
  CHECK (status <> 'CONTACT_VERIFIED' OR (contacted_at IS NOT NULL AND verified_at IS NOT NULL AND verification_method='ZALO_MANUAL')),
  CHECK (status <> 'CLOSED' OR (closed_at IS NOT NULL AND close_reason IS NOT NULL)),
  CHECK (verification_method IS NULL OR verified_at IS NOT NULL)
);

INSERT INTO acquisition_intents_v100
SELECT id,lead_id,source_brand,source_surface,intent_kind,child_age,provenance_json,status,verification_method,
       contacted_at,verified_at,closed_at,close_reason,created_at,updated_at,version
FROM acquisition_intents;

DROP TABLE acquisition_intents;
ALTER TABLE acquisition_intents_v100 RENAME TO acquisition_intents;

CREATE INDEX idx_acquisition_intents_queue ON acquisition_intents(status, created_at DESC);
CREATE INDEX idx_acquisition_intents_lead ON acquisition_intents(lead_id, created_at DESC);
CREATE UNIQUE INDEX idx_acquisition_intents_pancake_active
  ON acquisition_intents(lead_id)
  WHERE source_surface='PANCAKE' AND status<>'CLOSED';

CREATE TRIGGER acquisition_intents_no_delete
BEFORE DELETE ON acquisition_intents
BEGIN SELECT RAISE(ABORT,'ACQUISITION_INTENT_DELETE_FORBIDDEN'); END;

ALTER TABLE acquisition_pancake_channels
  ADD COLUMN source_brand TEXT NOT NULL DEFAULT 'PINO_HOUSE'
  CHECK (source_brand IN ('PINO_HOUSE','TOPPI'));

DROP TRIGGER acquisition_pancake_channels_key_immutable;
CREATE TRIGGER acquisition_pancake_channels_key_immutable
BEFORE UPDATE OF provider_page_id,channel,created_at ON acquisition_pancake_channels
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_CHANNEL_KEY_IMMUTABLE'); END;

CREATE TRIGGER acquisition_pancake_channels_discovery_transition_guard
BEFORE UPDATE OF discovered_by ON acquisition_pancake_channels
WHEN NOT (OLD.discovered_by='PANCAKE_EVENT' AND NEW.discovered_by='MANUAL')
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_CHANNEL_DISCOVERY_TRANSITION_FORBIDDEN'); END;

CREATE TABLE acquisition_pancake_webhook_claims (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  provider_page_id TEXT NOT NULL CHECK (length(trim(provider_page_id)) BETWEEN 1 AND 160),
  provider_message_id TEXT NOT NULL CHECK (length(trim(provider_message_id)) BETWEEN 1 AND 320),
  provider_conversation_id TEXT NOT NULL CHECK (length(trim(provider_conversation_id)) BETWEEN 1 AND 320),
  provider_customer_id TEXT NOT NULL CHECK (length(trim(provider_customer_id)) BETWEEN 1 AND 160),
  status TEXT NOT NULL CHECK (status IN ('PROCESSING','COMPLETED')),
  lease_token TEXT NOT NULL CHECK (length(lease_token)=36 AND lower(lease_token)=lease_token AND substr(lease_token,15,1)='7'),
  lease_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  UNIQUE(provider_page_id,provider_message_id)
);

CREATE TRIGGER acquisition_pancake_webhook_claims_no_delete
BEFORE DELETE ON acquisition_pancake_webhook_claims
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_WEBHOOK_CLAIM_IMMUTABLE'); END;

CREATE TRIGGER acquisition_pancake_webhook_claims_terminal_guard
BEFORE UPDATE ON acquisition_pancake_webhook_claims
WHEN OLD.status='COMPLETED'
  OR NEW.id<>OLD.id
  OR NEW.provider_page_id<>OLD.provider_page_id
  OR NEW.provider_message_id<>OLD.provider_message_id
  OR NEW.provider_conversation_id<>OLD.provider_conversation_id
  OR NEW.provider_customer_id<>OLD.provider_customer_id
  OR NEW.created_at<>OLD.created_at
  OR NEW.version<>OLD.version+1
  OR NOT (
    (OLD.status='PROCESSING' AND NEW.status='PROCESSING')
    OR (OLD.status='PROCESSING' AND NEW.status='COMPLETED')
  )
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_WEBHOOK_CLAIM_IMMUTABLE'); END;

CREATE TABLE acquisition_pancake_webhook_receipts (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  provider_page_id TEXT NOT NULL CHECK (length(trim(provider_page_id)) BETWEEN 1 AND 160),
  provider_message_id TEXT NOT NULL CHECK (length(trim(provider_message_id)) BETWEEN 1 AND 320),
  provider_conversation_id TEXT NOT NULL CHECK (length(trim(provider_conversation_id)) BETWEEN 1 AND 320),
  provider_customer_id TEXT NOT NULL CHECK (length(trim(provider_customer_id)) BETWEEN 1 AND 160),
  external_identity_id TEXT NOT NULL REFERENCES acquisition_external_identities(id) ON DELETE RESTRICT,
  lead_id TEXT NOT NULL REFERENCES acquisition_leads(id) ON DELETE RESTRICT,
  intent_id TEXT NOT NULL REFERENCES acquisition_intents(id) ON DELETE RESTRICT,
  conversation_id TEXT NOT NULL REFERENCES acquisition_pancake_conversations(id) ON DELETE RESTRICT,
  outcome TEXT NOT NULL CHECK (outcome IN ('CREATED','REUSED')),
  received_at TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  UNIQUE(provider_page_id,provider_message_id)
);

CREATE INDEX idx_acquisition_pancake_webhook_receipts_identity
  ON acquisition_pancake_webhook_receipts(external_identity_id,completed_at DESC);

CREATE TRIGGER acquisition_pancake_webhook_receipts_no_update
BEFORE UPDATE ON acquisition_pancake_webhook_receipts
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_WEBHOOK_RECEIPT_IMMUTABLE'); END;

CREATE TRIGGER acquisition_pancake_webhook_receipts_no_delete
BEFORE DELETE ON acquisition_pancake_webhook_receipts
BEGIN SELECT RAISE(ABORT,'ACQUISITION_PANCAKE_WEBHOOK_RECEIPT_IMMUTABLE'); END;

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
