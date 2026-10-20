-- PAP-665: durable TV replay command outbox. No domain event is republished.
-- An operator write must authenticate ACL, resolve the unique live session, and
-- commit idempotency receipt + audit + command atomically before TV polling.
CREATE TABLE pinoria_tv_replay_commands (
  id TEXT PRIMARY KEY NOT NULL,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  display_id TEXT NOT NULL REFERENCES display_definitions(id) ON DELETE RESTRICT,
  session_id TEXT NOT NULL REFERENCES display_runtime_sessions(id) ON DELETE RESTRICT,
  device_id TEXT NOT NULL REFERENCES display_devices(id) ON DELETE RESTRICT,
  presentation_id TEXT NOT NULL REFERENCES pinoria_tv_presentation_events(id) ON DELETE RESTRICT,
  command_revision INTEGER NOT NULL CHECK (command_revision > 0),
  idempotency_key_hash TEXT NOT NULL UNIQUE CHECK (length(idempotency_key_hash)=64),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint)=64),
  created_at TEXT NOT NULL,
  resolution TEXT NOT NULL DEFAULT 'PENDING' CHECK (resolution IN ('PENDING','ACKED','CANCELED')),
  resolved_at TEXT,
  CHECK ((resolution='PENDING' AND resolved_at IS NULL) OR
    (resolution!='PENDING' AND resolved_at IS NOT NULL AND resolved_at>=created_at)),
  UNIQUE(display_id,command_revision)
);
-- Never deliver two pending replays to a single physical display concurrently.
CREATE UNIQUE INDEX idx_pinoria_tv_replay_one_pending_display
  ON pinoria_tv_replay_commands(display_id) WHERE resolution='PENDING';
CREATE INDEX idx_pinoria_tv_replay_session_pending
  ON pinoria_tv_replay_commands(session_id,resolution,command_revision);
CREATE TRIGGER pinoria_tv_replay_identity_immutable
BEFORE UPDATE OF id,center_id,display_id,session_id,device_id,presentation_id,command_revision,idempotency_key_hash,request_fingerprint,created_at
ON pinoria_tv_replay_commands
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_REPLAY_IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER pinoria_tv_replay_resolution_fence
BEFORE UPDATE OF resolution,resolved_at ON pinoria_tv_replay_commands
WHEN OLD.resolution!='PENDING' OR NEW.resolution='PENDING'
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_REPLAY_RESOLUTION_INVALID'); END;
CREATE TRIGGER pinoria_tv_replay_no_delete
BEFORE DELETE ON pinoria_tv_replay_commands
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_REPLAY_DELETE_FORBIDDEN'); END;
