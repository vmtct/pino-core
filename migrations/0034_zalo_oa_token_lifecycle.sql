-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE zalo_oa_token_states (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  integration_key TEXT NOT NULL UNIQUE CHECK(length(trim(integration_key)) BETWEEN 1 AND 80),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','REAUTH_REQUIRED')),
  access_token_ciphertext TEXT NOT NULL CHECK(length(access_token_ciphertext) BETWEEN 16 AND 8192),
  access_token_iv TEXT NOT NULL CHECK(length(access_token_iv)=16),
  refresh_token_ciphertext TEXT NOT NULL CHECK(length(refresh_token_ciphertext) BETWEEN 16 AND 8192),
  refresh_token_iv TEXT NOT NULL CHECK(length(refresh_token_iv)=16),
  access_expires_at TEXT NOT NULL,
  token_version INTEGER NOT NULL CHECK(token_version>=1),
  refreshed_at TEXT NOT NULL,
  refresh_lease_id TEXT CHECK(refresh_lease_id IS NULL OR (length(refresh_lease_id)=36 AND lower(refresh_lease_id)=refresh_lease_id AND substr(refresh_lease_id,15,1)='7')),
  refresh_lease_expires_at TEXT,
  reauth_required_at TEXT,
  reauth_reason_code TEXT CHECK(reauth_reason_code IS NULL OR reauth_reason_code='REFRESH_OUTCOME_UNCERTAIN'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK(access_expires_at>refreshed_at),
  CHECK((refresh_lease_id IS NULL AND refresh_lease_expires_at IS NULL) OR (refresh_lease_id IS NOT NULL AND refresh_lease_expires_at IS NOT NULL)),
  CHECK((status='ACTIVE' AND reauth_required_at IS NULL AND reauth_reason_code IS NULL) OR (status='REAUTH_REQUIRED' AND reauth_required_at IS NOT NULL AND reauth_reason_code IS NOT NULL))
);

CREATE INDEX idx_zalo_oa_token_states_refresh_lease
  ON zalo_oa_token_states(status,refresh_lease_expires_at);

CREATE TRIGGER zalo_oa_token_state_update_guard BEFORE UPDATE ON zalo_oa_token_states WHEN
  NEW.id<>OLD.id
  OR NEW.integration_key<>OLD.integration_key
  OR NEW.created_at<>OLD.created_at
  OR NEW.token_version<OLD.token_version
  OR NEW.token_version>OLD.token_version+1
  OR (NEW.token_version=OLD.token_version AND (
    NEW.access_token_ciphertext<>OLD.access_token_ciphertext
    OR NEW.access_token_iv<>OLD.access_token_iv
    OR NEW.refresh_token_ciphertext<>OLD.refresh_token_ciphertext
    OR NEW.refresh_token_iv<>OLD.refresh_token_iv
    OR NEW.access_expires_at<>OLD.access_expires_at
    OR NEW.refreshed_at<>OLD.refreshed_at
  ))
  OR (NEW.token_version=OLD.token_version+1 AND NOT (
    (OLD.status='ACTIVE' AND OLD.refresh_lease_id IS NOT NULL AND NEW.status='ACTIVE' AND NEW.refresh_lease_id IS NULL)
    OR (OLD.status='REAUTH_REQUIRED' AND OLD.refresh_lease_id IS NULL AND NEW.status='ACTIVE' AND NEW.refresh_lease_id IS NULL)
  ))
  OR (OLD.status='ACTIVE' AND NEW.status='REAUTH_REQUIRED' AND (
    OLD.refresh_lease_id IS NULL OR NEW.token_version<>OLD.token_version OR NEW.refresh_lease_id IS NOT NULL
  ))
  OR (OLD.status='REAUTH_REQUIRED' AND NEW.status='REAUTH_REQUIRED' AND (
    NEW.token_version<>OLD.token_version
    OR NEW.refresh_lease_id IS NOT NULL
    OR NEW.reauth_required_at<>OLD.reauth_required_at
    OR NEW.reauth_reason_code<>OLD.reauth_reason_code
  ))
BEGIN SELECT RAISE(ABORT,'ZALO_OA_TOKEN_STATE_INVALID_UPDATE'); END;

CREATE TRIGGER zalo_oa_token_state_delete_guard BEFORE DELETE ON zalo_oa_token_states
BEGIN SELECT RAISE(ABORT,'ZALO_OA_TOKEN_STATE_IMMUTABLE'); END;
