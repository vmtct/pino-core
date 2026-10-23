-- PAP-659: session-bound renderer diagnostics; no playback ACK implied.
-- Only server-authenticated runtime intake may populate these columns.
CREATE TABLE pinoria_tv_runtime_observations (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES display_runtime_sessions(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  display_id TEXT NOT NULL REFERENCES display_definitions(id) ON DELETE RESTRICT,
  device_id TEXT NOT NULL REFERENCES display_devices(id) ON DELETE RESTRICT,
  build_digest TEXT NOT NULL CHECK (length(build_digest)=64 AND build_digest NOT GLOB '*[^0-9a-f]*'),
  applied_config_revision INTEGER NOT NULL CHECK (applied_config_revision>0),
  asset_status TEXT NOT NULL CHECK (asset_status IN ('READY','DEGRADED','UNKNOWN')),
  received_at TEXT NOT NULL
);
CREATE INDEX idx_pinoria_tv_runtime_observations_center_fresh
  ON pinoria_tv_runtime_observations(center_id,received_at DESC);
CREATE TRIGGER pinoria_tv_runtime_observation_identity_immutable
BEFORE UPDATE OF session_id,center_id,display_id,device_id ON pinoria_tv_runtime_observations
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_OBSERVATION_IDENTITY_IMMUTABLE'); END;