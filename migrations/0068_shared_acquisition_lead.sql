PRAGMA foreign_keys = ON;

CREATE TABLE acquisition_leads (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  contact_type TEXT NOT NULL CHECK (contact_type='PHONE'),
  normalized_contact_value TEXT NOT NULL CHECK (
    length(normalized_contact_value)=10
    AND substr(normalized_contact_value,1,1)='0'
    AND normalized_contact_value NOT GLOB '*[^0-9]*'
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

CREATE TABLE acquisition_intents (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  lead_id TEXT NOT NULL REFERENCES acquisition_leads(id) ON DELETE RESTRICT,
  source_brand TEXT NOT NULL CHECK (source_brand IN ('PINO_HOUSE','TOPPI')),
  source_surface TEXT NOT NULL CHECK (source_surface IN ('PINO_HOUSE_WEB','TOPPI_WEB','STAFF')),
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
    (source_brand='PINO_HOUSE' AND source_surface IN ('PINO_HOUSE_WEB','STAFF'))
    OR (source_brand='TOPPI' AND source_surface IN ('TOPPI_WEB','STAFF'))
  ),
  CHECK (status <> 'CONTACTED' OR contacted_at IS NOT NULL),
  CHECK (status <> 'CONTACT_VERIFIED' OR (contacted_at IS NOT NULL AND verified_at IS NOT NULL AND verification_method='ZALO_MANUAL')),
  CHECK (status <> 'CLOSED' OR (closed_at IS NOT NULL AND close_reason IS NOT NULL)),
  CHECK (verification_method IS NULL OR verified_at IS NOT NULL)
);

CREATE INDEX idx_acquisition_intents_queue ON acquisition_intents(status, created_at DESC);
CREATE INDEX idx_acquisition_intents_lead ON acquisition_intents(lead_id, created_at DESC);

CREATE TRIGGER acquisition_leads_no_delete
BEFORE DELETE ON acquisition_leads
BEGIN SELECT RAISE(ABORT,'ACQUISITION_LEAD_DELETE_FORBIDDEN'); END;

CREATE TRIGGER acquisition_intents_no_delete
BEFORE DELETE ON acquisition_intents
BEGIN SELECT RAISE(ABORT,'ACQUISITION_INTENT_DELETE_FORBIDDEN'); END;