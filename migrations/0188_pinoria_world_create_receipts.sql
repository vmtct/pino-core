-- PAP-2097 pending ordinal allocation. Do not apply to any live D1.
CREATE TABLE pinoria_world_create_receipts (
  key_hash TEXT PRIMARY KEY NOT NULL CHECK(length(key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
  world_id TEXT NOT NULL UNIQUE REFERENCES pinoria_worlds(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
);
