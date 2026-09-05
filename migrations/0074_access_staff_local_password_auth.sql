-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE access_staff_password_credentials (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  login_identifier TEXT NOT NULL UNIQUE CHECK(length(login_identifier) BETWEEN 3 AND 320 AND login_identifier=lower(trim(login_identifier))),
  password_hash TEXT NOT NULL CHECK(length(password_hash)>=43),
  password_salt TEXT NOT NULL CHECK(length(password_salt)>=22),
  kdf TEXT NOT NULL DEFAULT 'PBKDF2_SHA256' CHECK(kdf='PBKDF2_SHA256'),
  iterations INTEGER NOT NULL CHECK(iterations BETWEEN 100000 AND 1000000),
  pepper_version INTEGER NOT NULL DEFAULT 1 CHECK(pepper_version=1),
  failed_attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(failed_attempt_count BETWEEN 0 AND 5),
  locked_until TEXT,
  configured_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE INDEX idx_access_staff_password_credentials_lock
  ON access_staff_password_credentials(locked_until, user_id);

CREATE TABLE access_staff_sessions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND token_hash=lower(token_hash)),
  authentication_method TEXT NOT NULL CHECK(authentication_method IN ('PASSWORD','PIN')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK(expires_at>issued_at),
  last_used_at TEXT NOT NULL,
  revoked_at TEXT,
  revocation_reason TEXT CHECK(revocation_reason IS NULL OR length(trim(revocation_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND revocation_reason IS NOT NULL))
);
CREATE INDEX idx_access_staff_sessions_user_active
  ON access_staff_sessions(user_id,expires_at)
  WHERE revoked_at IS NULL;

CREATE TRIGGER access_staff_session_identity_immutable
BEFORE UPDATE ON access_staff_sessions
WHEN NEW.id<>OLD.id
  OR NEW.user_id<>OLD.user_id
  OR NEW.token_hash<>OLD.token_hash
  OR NEW.authentication_method<>OLD.authentication_method
  OR NEW.issued_at<>OLD.issued_at
  OR NEW.expires_at<>OLD.expires_at
  OR NEW.created_at<>OLD.created_at
  OR NEW.version<>OLD.version+1
BEGIN
  SELECT RAISE(ABORT,'ACCESS_STAFF_SESSION_IMMUTABLE');
END;

CREATE TRIGGER access_staff_session_delete_guard
BEFORE DELETE ON access_staff_sessions
BEGIN
  SELECT RAISE(ABORT,'ACCESS_STAFF_SESSION_IMMUTABLE');
END;
