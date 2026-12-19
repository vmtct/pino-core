-- PAP-2941 MIG-0230: Parent-owned non-auth contact channels for Center Student Intake.
CREATE TABLE parent_contact_channels (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  channel_type TEXT NOT NULL CHECK (channel_type IN ('FACEBOOK','ZALO')),
  contact_value TEXT NOT NULL CHECK (length(contact_value) BETWEEN 1 AND 320 AND contact_value=trim(contact_value)),
  created_at TEXT NOT NULL,
  retired_at TEXT CHECK (retired_at IS NULL OR retired_at>=created_at),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>=1),
  CHECK (channel_type='FACEBOOK' OR (substr(contact_value,1,1)='+' AND length(contact_value) BETWEEN 9 AND 16 AND ltrim(substr(contact_value,2),'0123456789')=''))
);
CREATE UNIQUE INDEX idx_parent_contact_channels_active_type ON parent_contact_channels(parent_user_id,channel_type) WHERE retired_at IS NULL;
