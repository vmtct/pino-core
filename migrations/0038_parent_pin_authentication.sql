-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE parent_pin_credentials (
  parent_user_id TEXT PRIMARY KEY NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  credential_version INTEGER NOT NULL CHECK(credential_version>=1),
  pin_hash TEXT NOT NULL CHECK(length(pin_hash)=43),
  pin_salt TEXT NOT NULL CHECK(length(pin_salt)=22),
  pepper_version INTEGER NOT NULL CHECK(pepper_version=1),
  must_change INTEGER NOT NULL CHECK(must_change IN (0,1)),
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED')),
  issued_at TEXT NOT NULL,
  expires_at TEXT,
  changed_at TEXT,
  temporary_authenticated_at TEXT,
  failed_attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(failed_attempt_count BETWEEN 0 AND 5),
  locked_until TEXT,
  updated_at TEXT NOT NULL,
  CHECK((must_change=1 AND expires_at IS NOT NULL AND changed_at IS NULL) OR (must_change=0 AND expires_at IS NULL AND temporary_authenticated_at IS NULL)),
  CHECK(expires_at IS NULL OR expires_at>issued_at),
  CHECK(temporary_authenticated_at IS NULL OR (must_change=1 AND temporary_authenticated_at>=issued_at)),
  CHECK((failed_attempt_count<5 AND locked_until IS NULL) OR (failed_attempt_count=5 AND locked_until IS NOT NULL))
);

CREATE TRIGGER parent_pin_credential_delete_guard BEFORE DELETE ON parent_pin_credentials
BEGIN SELECT RAISE(ABORT,'PARENT_PIN_CREDENTIAL_DELETE_FORBIDDEN'); END;

CREATE TABLE parent_pin_change_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  credential_version INTEGER NOT NULL CHECK(credential_version>=1),
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND lower(token_hash)=token_hash AND token_hash NOT GLOB '*[^0-9a-f]*'),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  revoked_at TEXT,
  revocation_reason TEXT CHECK(revocation_reason IS NULL OR length(trim(revocation_reason)) BETWEEN 1 AND 160),
  created_at TEXT NOT NULL,
  CHECK(expires_at>issued_at),
  CHECK(consumed_at IS NULL OR consumed_at>=issued_at),
  CHECK((revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND revocation_reason IS NOT NULL)),
  CHECK(NOT(consumed_at IS NOT NULL AND revoked_at IS NOT NULL))
);

CREATE INDEX idx_parent_pin_change_sessions_parent ON parent_pin_change_sessions(parent_user_id,expires_at);
CREATE UNIQUE INDEX idx_parent_pin_change_session_one_credential ON parent_pin_change_sessions(parent_user_id,credential_version);

CREATE TRIGGER parent_pin_change_session_lineage_insert BEFORE INSERT ON parent_pin_change_sessions WHEN NOT EXISTS(
  SELECT 1 FROM parent_pin_credentials c WHERE c.parent_user_id=NEW.parent_user_id AND c.credential_version=NEW.credential_version
    AND c.status='ACTIVE' AND c.must_change=1 AND c.temporary_authenticated_at IS NOT NULL
) BEGIN SELECT RAISE(ABORT,'PARENT_PIN_CHANGE_SESSION_LINEAGE_INVALID'); END;

CREATE TRIGGER parent_pin_change_session_update_guard BEFORE UPDATE ON parent_pin_change_sessions WHEN
  NEW.id<>OLD.id OR NEW.parent_user_id<>OLD.parent_user_id OR NEW.credential_version<>OLD.credential_version
  OR NEW.token_hash<>OLD.token_hash OR NEW.issued_at<>OLD.issued_at OR NEW.expires_at<>OLD.expires_at OR NEW.created_at<>OLD.created_at
  OR OLD.consumed_at IS NOT NULL OR OLD.revoked_at IS NOT NULL
  OR ((NEW.consumed_at IS NULL)=(NEW.revoked_at IS NULL))
BEGIN SELECT RAISE(ABORT,'PARENT_PIN_CHANGE_SESSION_IMMUTABLE'); END;

CREATE TRIGGER parent_pin_change_session_delete_guard BEFORE DELETE ON parent_pin_change_sessions
BEGIN SELECT RAISE(ABORT,'PARENT_PIN_CHANGE_SESSION_IMMUTABLE'); END;

DROP TRIGGER parent_auth_session_challenge_owner_insert;
DROP TRIGGER parent_auth_session_update_guard;
DROP TRIGGER parent_auth_session_delete_guard;

CREATE TABLE parent_auth_sessions_v38 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  auth_method TEXT NOT NULL CHECK(auth_method IN ('OTP','PIN')),
  source_auth_challenge_id TEXT UNIQUE REFERENCES parent_auth_challenges(id) ON DELETE RESTRICT,
  source_pin_credential_version INTEGER CHECK(source_pin_credential_version IS NULL OR source_pin_credential_version>=1),
  source_pin_change_session_id TEXT UNIQUE REFERENCES parent_pin_change_sessions(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND lower(token_hash)=token_hash AND token_hash NOT GLOB '*[^0-9a-f]*'),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revocation_reason TEXT CHECK(revocation_reason IS NULL OR length(trim(revocation_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  CHECK((auth_method='OTP' AND source_auth_challenge_id IS NOT NULL AND source_pin_credential_version IS NULL AND source_pin_change_session_id IS NULL) OR (auth_method='PIN' AND source_auth_challenge_id IS NULL AND source_pin_credential_version IS NOT NULL)),
  CHECK(expires_at>issued_at),
  CHECK((revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_at>=issued_at AND revocation_reason IS NOT NULL))
);

INSERT INTO parent_auth_sessions_v38(
  id,parent_user_id,auth_method,source_auth_challenge_id,source_pin_credential_version,source_pin_change_session_id,
  token_hash,issued_at,expires_at,revoked_at,revocation_reason,created_at,version
)
SELECT id,parent_user_id,'OTP',source_auth_challenge_id,NULL,NULL,token_hash,issued_at,expires_at,revoked_at,revocation_reason,created_at,version
FROM parent_auth_sessions;

DROP TABLE parent_auth_sessions;
ALTER TABLE parent_auth_sessions_v38 RENAME TO parent_auth_sessions;

CREATE INDEX idx_parent_auth_sessions_parent ON parent_auth_sessions(parent_user_id,expires_at,revoked_at);

CREATE TRIGGER parent_auth_session_lineage_insert BEFORE INSERT ON parent_auth_sessions WHEN
  (NEW.auth_method='OTP' AND NOT EXISTS(
    SELECT 1 FROM parent_auth_challenges c WHERE c.id=NEW.source_auth_challenge_id AND c.parent_user_id=NEW.parent_user_id AND c.consumed_at IS NOT NULL
  )) OR (NEW.auth_method='PIN' AND NOT EXISTS(
    SELECT 1 FROM parent_pin_credentials c WHERE c.parent_user_id=NEW.parent_user_id AND c.credential_version=NEW.source_pin_credential_version AND c.status='ACTIVE'
  )) OR (NEW.auth_method='PIN' AND NEW.source_pin_change_session_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM parent_pin_change_sessions s WHERE s.id=NEW.source_pin_change_session_id AND s.parent_user_id=NEW.parent_user_id
      AND s.credential_version+1=NEW.source_pin_credential_version AND s.consumed_at IS NOT NULL
  ))
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_LINEAGE_INVALID'); END;

CREATE TRIGGER parent_auth_session_update_guard BEFORE UPDATE ON parent_auth_sessions WHEN
  NEW.id<>OLD.id OR NEW.parent_user_id<>OLD.parent_user_id OR NEW.auth_method<>OLD.auth_method
  OR NEW.source_auth_challenge_id IS NOT OLD.source_auth_challenge_id
  OR NEW.source_pin_credential_version IS NOT OLD.source_pin_credential_version
  OR NEW.source_pin_change_session_id IS NOT OLD.source_pin_change_session_id
  OR NEW.token_hash<>OLD.token_hash OR NEW.issued_at<>OLD.issued_at OR NEW.expires_at<>OLD.expires_at
  OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1 OR OLD.revoked_at IS NOT NULL
  OR NEW.revoked_at IS NULL OR NEW.revocation_reason IS NULL
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_IMMUTABLE'); END;

CREATE TRIGGER parent_auth_session_delete_guard BEFORE DELETE ON parent_auth_sessions
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_IMMUTABLE'); END;

PRAGMA foreign_key_check;
PRAGMA defer_foreign_keys = OFF;
