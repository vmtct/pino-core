PRAGMA foreign_keys = ON;

CREATE TABLE access_staff_password_reset_challenges (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND token_hash=lower(token_hash)),
  credential_version INTEGER NOT NULL CHECK(credential_version>0),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL CHECK(expires_at>issued_at),
  consumed_at TEXT,
  revoked_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(NOT(consumed_at IS NOT NULL AND revoked_at IS NOT NULL))
);

CREATE UNIQUE INDEX idx_access_staff_password_reset_active_user
  ON access_staff_password_reset_challenges(user_id)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE INDEX idx_access_staff_password_reset_expiry
  ON access_staff_password_reset_challenges(expires_at,user_id);

CREATE TRIGGER access_staff_password_reset_identity_immutable
BEFORE UPDATE ON access_staff_password_reset_challenges
WHEN NEW.id<>OLD.id
  OR NEW.user_id<>OLD.user_id
  OR NEW.token_hash<>OLD.token_hash
  OR NEW.credential_version<>OLD.credential_version
  OR NEW.issued_at<>OLD.issued_at
  OR NEW.expires_at<>OLD.expires_at
  OR NEW.version<>OLD.version+1
BEGIN
  SELECT RAISE(ABORT,'ACCESS_STAFF_PASSWORD_RESET_IMMUTABLE');
END;

CREATE TRIGGER access_staff_password_reset_delete_guard
BEFORE DELETE ON access_staff_password_reset_challenges
BEGIN
  SELECT RAISE(ABORT,'ACCESS_STAFF_PASSWORD_RESET_IMMUTABLE');
END;
