PRAGMA foreign_keys = ON;

CREATE TABLE workforce_staff_onboarding_commands (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK (length(idempotency_key_hash) = 64 AND lower(idempotency_key_hash) = idempotency_key_hash),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64 AND lower(request_fingerprint) = request_fingerprint),
  command_type TEXT NOT NULL CHECK (command_type IN ('ONBOARD_STAFF_RECORD_ONLY', 'ONBOARD_STAFF_WITH_ACCESS', 'PROVISION_ACCESS_FOR_STAFF')),
  status TEXT NOT NULL CHECK (status = 'success'),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  created_at TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  request_id TEXT NOT NULL
);

CREATE INDEX idx_workforce_staff_onboarding_commands_actor
  ON workforce_staff_onboarding_commands (created_by_user_id, created_at);
