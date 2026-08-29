PRAGMA defer_foreign_keys = ON;

CREATE TABLE piner_handoffs (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND lower(token_hash)=token_hash AND token_hash NOT GLOB '*[^0-9a-f]*'),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  redeemed_at TEXT,
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  CHECK(expires_at>issued_at),
  CHECK(redeemed_at IS NULL OR redeemed_at>=issued_at)
);

CREATE INDEX idx_piner_handoffs_parent_student ON piner_handoffs(parent_user_id,student_profile_id,expires_at);
CREATE INDEX idx_piner_handoffs_expiry ON piner_handoffs(expires_at,redeemed_at);

CREATE TRIGGER piner_handoff_update_guard BEFORE UPDATE ON piner_handoffs WHEN
  NEW.id<>OLD.id OR NEW.parent_user_id<>OLD.parent_user_id OR NEW.student_profile_id<>OLD.student_profile_id
  OR NEW.token_hash<>OLD.token_hash OR NEW.issued_at<>OLD.issued_at OR NEW.expires_at<>OLD.expires_at
  OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1 OR OLD.redeemed_at IS NOT NULL
  OR NEW.redeemed_at IS NULL
BEGIN SELECT RAISE(ABORT,'PINER_HANDOFF_IMMUTABLE'); END;

CREATE TRIGGER piner_handoff_delete_guard BEFORE DELETE ON piner_handoffs
BEGIN SELECT RAISE(ABORT,'PINER_HANDOFF_IMMUTABLE'); END;

DROP TRIGGER parent_auth_session_lineage_insert;
DROP TRIGGER parent_auth_session_update_guard;
DROP TRIGGER parent_auth_session_delete_guard;

CREATE TABLE parent_auth_sessions_v52 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  parent_user_id TEXT NOT NULL REFERENCES parent_users(id) ON DELETE RESTRICT,
  auth_method TEXT NOT NULL CHECK(auth_method IN ('OTP','PIN','HANDOFF')),
  source_auth_challenge_id TEXT UNIQUE REFERENCES parent_auth_challenges(id) ON DELETE RESTRICT,
  source_pin_credential_version INTEGER CHECK(source_pin_credential_version IS NULL OR source_pin_credential_version>=1),
  source_pin_change_session_id TEXT UNIQUE REFERENCES parent_pin_change_sessions(id) ON DELETE RESTRICT,
  source_piner_handoff_id TEXT UNIQUE REFERENCES piner_handoffs(id) ON DELETE RESTRICT,
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND lower(token_hash)=token_hash AND token_hash NOT GLOB '*[^0-9a-f]*'),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revocation_reason TEXT CHECK(revocation_reason IS NULL OR length(trim(revocation_reason)) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  CHECK((auth_method='OTP' AND source_auth_challenge_id IS NOT NULL AND source_pin_credential_version IS NULL AND source_pin_change_session_id IS NULL AND source_piner_handoff_id IS NULL)
    OR (auth_method='PIN' AND source_auth_challenge_id IS NULL AND source_pin_credential_version IS NOT NULL AND source_piner_handoff_id IS NULL)
    OR (auth_method='HANDOFF' AND source_auth_challenge_id IS NULL AND source_pin_credential_version IS NULL AND source_pin_change_session_id IS NULL AND source_piner_handoff_id IS NOT NULL)),
  CHECK(expires_at>issued_at),
  CHECK((revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_at>=issued_at AND revocation_reason IS NOT NULL))
);

INSERT INTO parent_auth_sessions_v52(
  id,parent_user_id,auth_method,source_auth_challenge_id,source_pin_credential_version,source_pin_change_session_id,
  source_piner_handoff_id,token_hash,issued_at,expires_at,revoked_at,revocation_reason,created_at,version
)
SELECT id,parent_user_id,auth_method,source_auth_challenge_id,source_pin_credential_version,source_pin_change_session_id,
  NULL,token_hash,issued_at,expires_at,revoked_at,revocation_reason,created_at,version
FROM parent_auth_sessions;

DROP TABLE parent_auth_sessions;
ALTER TABLE parent_auth_sessions_v52 RENAME TO parent_auth_sessions;
CREATE INDEX idx_parent_auth_sessions_parent ON parent_auth_sessions(parent_user_id,expires_at,revoked_at);

CREATE TRIGGER parent_auth_session_lineage_insert BEFORE INSERT ON parent_auth_sessions WHEN
  (NEW.auth_method='OTP' AND NOT EXISTS(
    SELECT 1 FROM parent_auth_challenges c WHERE c.id=NEW.source_auth_challenge_id AND c.parent_user_id=NEW.parent_user_id AND c.consumed_at IS NOT NULL
  )) OR (NEW.auth_method='PIN' AND NOT EXISTS(
    SELECT 1 FROM parent_pin_credentials c WHERE c.parent_user_id=NEW.parent_user_id AND c.credential_version=NEW.source_pin_credential_version AND c.status='ACTIVE'
  )) OR (NEW.auth_method='PIN' AND NEW.source_pin_change_session_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM parent_pin_change_sessions s WHERE s.id=NEW.source_pin_change_session_id AND s.parent_user_id=NEW.parent_user_id
      AND s.credential_version+1=NEW.source_pin_credential_version AND s.consumed_at IS NOT NULL
  )) OR (NEW.auth_method='HANDOFF' AND NOT EXISTS(
    SELECT 1 FROM piner_handoffs h WHERE h.id=NEW.source_piner_handoff_id AND h.parent_user_id=NEW.parent_user_id AND h.redeemed_at IS NOT NULL
  ))
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_LINEAGE_INVALID'); END;

CREATE TRIGGER parent_auth_session_update_guard BEFORE UPDATE ON parent_auth_sessions WHEN
  NEW.id<>OLD.id OR NEW.parent_user_id<>OLD.parent_user_id OR NEW.auth_method<>OLD.auth_method
  OR NEW.source_auth_challenge_id IS NOT OLD.source_auth_challenge_id
  OR NEW.source_pin_credential_version IS NOT OLD.source_pin_credential_version
  OR NEW.source_pin_change_session_id IS NOT OLD.source_pin_change_session_id
  OR NEW.source_piner_handoff_id IS NOT OLD.source_piner_handoff_id
  OR NEW.token_hash<>OLD.token_hash OR NEW.issued_at<>OLD.issued_at OR NEW.expires_at<>OLD.expires_at
  OR NEW.created_at<>OLD.created_at OR NEW.version<>OLD.version+1 OR OLD.revoked_at IS NOT NULL
  OR NEW.revoked_at IS NULL OR NEW.revocation_reason IS NULL
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_IMMUTABLE'); END;

CREATE TRIGGER parent_auth_session_delete_guard BEFORE DELETE ON parent_auth_sessions
BEGIN SELECT RAISE(ABORT,'PARENT_AUTH_SESSION_IMMUTABLE'); END;

PRAGMA foreign_key_check;
PRAGMA defer_foreign_keys = OFF;
