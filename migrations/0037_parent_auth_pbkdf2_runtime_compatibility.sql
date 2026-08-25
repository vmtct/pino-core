-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA defer_foreign_keys = ON;

DROP TRIGGER parent_auth_challenge_contact_owner_insert;
DROP TRIGGER parent_auth_challenge_update_guard;
DROP TRIGGER parent_auth_challenge_delete_guard;
DROP TRIGGER parent_auth_session_challenge_owner_insert;
DROP TRIGGER parent_auth_session_update_guard;
DROP TRIGGER parent_auth_session_delete_guard;

CREATE TABLE parent_auth_challenges_v37 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  parent_contact_identifier_id TEXT NOT NULL REFERENCES parent_contact_identifiers(id) ON DELETE RESTRICT,
  otp_verifier TEXT NOT NULL CHECK(length(otp_verifier)=43),
  otp_salt TEXT NOT NULL CHECK(length(otp_salt)=22),
  verifier_algorithm TEXT NOT NULL CHECK(verifier_algorithm='PBKDF2-HMAC-SHA-256'),
  verifier_iterations INTEGER NOT NULL CHECK(verifier_iterations IN (100000,210000)),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK(max_attempts=5),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  cancelled_at TEXT,
  cancellation_reason TEXT CHECK(cancellation_reason IS NULL OR length(trim(cancellation_reason)) BETWEEN 1 AND 160),
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  CHECK(expires_at>issued_at),
  CHECK(consumed_at IS NULL OR consumed_at>=issued_at),
  CHECK(cancelled_at IS NULL OR cancelled_at>=issued_at),
  CHECK(
    (consumed_at IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND attempt_count<max_attempts)
    OR (consumed_at IS NOT NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL AND attempt_count<max_attempts)
    OR (consumed_at IS NULL AND cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL)
  )
);

CREATE TABLE parent_auth_sessions_v37 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  source_auth_challenge_id TEXT NOT NULL UNIQUE REFERENCES parent_auth_challenges_v37(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND lower(token_hash)=token_hash AND token_hash NOT GLOB '*[^0-9a-f]*'),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revocation_reason TEXT CHECK(revocation_reason IS NULL OR length(trim(revocation_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  CHECK(expires_at>issued_at),
  CHECK((revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_at>=issued_at AND revocation_reason IS NOT NULL))
);

INSERT INTO parent_auth_challenges_v37(
  id,parent_user_id,parent_contact_identifier_id,otp_verifier,otp_salt,verifier_algorithm,verifier_iterations,
  attempt_count,max_attempts,issued_at,expires_at,consumed_at,cancelled_at,cancellation_reason,created_at,version
)
SELECT
  id,parent_user_id,parent_contact_identifier_id,otp_verifier,otp_salt,verifier_algorithm,verifier_iterations,
  attempt_count,max_attempts,issued_at,expires_at,consumed_at,cancelled_at,cancellation_reason,created_at,version
FROM parent_auth_challenges;

INSERT INTO parent_auth_sessions_v37(
  id,parent_user_id,source_auth_challenge_id,token_hash,issued_at,expires_at,revoked_at,revocation_reason,created_at,version
)
SELECT
  id,parent_user_id,source_auth_challenge_id,token_hash,issued_at,expires_at,revoked_at,revocation_reason,created_at,version
FROM parent_auth_sessions;

DROP TABLE parent_auth_sessions;
DROP TABLE parent_auth_challenges;
ALTER TABLE parent_auth_challenges_v37 RENAME TO parent_auth_challenges;
ALTER TABLE parent_auth_sessions_v37 RENAME TO parent_auth_sessions;

CREATE UNIQUE INDEX idx_parent_auth_challenge_one_open_contact
  ON parent_auth_challenges(parent_contact_identifier_id)
  WHERE consumed_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX idx_parent_auth_challenges_parent
  ON parent_auth_challenges(parent_user_id,issued_at);
CREATE INDEX idx_parent_auth_sessions_parent
  ON parent_auth_sessions(parent_user_id,expires_at,revoked_at);

CREATE TRIGGER parent_auth_challenge_contact_owner_insert BEFORE INSERT ON parent_auth_challenges WHEN NOT EXISTS(
  SELECT 1 FROM parent_contact_identifiers c
  WHERE c.id=NEW.parent_contact_identifier_id AND c.parent_user_id=NEW.parent_user_id
) BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_CONTACT_OWNER_INVALID'); END;

CREATE TRIGGER parent_auth_challenge_update_guard BEFORE UPDATE ON parent_auth_challenges WHEN
  NEW.id<>OLD.id
  OR NEW.parent_user_id<>OLD.parent_user_id
  OR NEW.parent_contact_identifier_id<>OLD.parent_contact_identifier_id
  OR NEW.otp_verifier<>OLD.otp_verifier
  OR NEW.otp_salt<>OLD.otp_salt
  OR NEW.verifier_algorithm<>OLD.verifier_algorithm
  OR NEW.verifier_iterations<>OLD.verifier_iterations
  OR NEW.max_attempts<>OLD.max_attempts
  OR NEW.issued_at<>OLD.issued_at
  OR NEW.expires_at<>OLD.expires_at
  OR NEW.created_at<>OLD.created_at
  OR NEW.version<>OLD.version+1
  OR OLD.consumed_at IS NOT NULL
  OR OLD.cancelled_at IS NOT NULL
  OR NEW.attempt_count<OLD.attempt_count
  OR NEW.attempt_count>OLD.attempt_count+1
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_CHALLENGE_IMMUTABLE'); END;

CREATE TRIGGER parent_auth_challenge_delete_guard BEFORE DELETE ON parent_auth_challenges
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_CHALLENGE_IMMUTABLE'); END;

CREATE TRIGGER parent_auth_session_challenge_owner_insert BEFORE INSERT ON parent_auth_sessions WHEN NOT EXISTS(
  SELECT 1 FROM parent_auth_challenges c
  WHERE c.id=NEW.source_auth_challenge_id
    AND c.parent_user_id=NEW.parent_user_id
    AND c.consumed_at IS NOT NULL
) BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_LINEAGE_INVALID'); END;

CREATE TRIGGER parent_auth_session_update_guard BEFORE UPDATE ON parent_auth_sessions WHEN
  NEW.id<>OLD.id
  OR NEW.parent_user_id<>OLD.parent_user_id
  OR NEW.source_auth_challenge_id<>OLD.source_auth_challenge_id
  OR NEW.token_hash<>OLD.token_hash
  OR NEW.issued_at<>OLD.issued_at
  OR NEW.expires_at<>OLD.expires_at
  OR NEW.created_at<>OLD.created_at
  OR NEW.version<>OLD.version+1
  OR OLD.revoked_at IS NOT NULL
  OR NEW.revoked_at IS NULL
  OR NEW.revocation_reason IS NULL
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_IMMUTABLE'); END;

CREATE TRIGGER parent_auth_session_delete_guard BEFORE DELETE ON parent_auth_sessions
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_IMMUTABLE'); END;

PRAGMA foreign_key_check;
PRAGMA defer_foreign_keys = OFF;
