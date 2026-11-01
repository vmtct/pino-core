-- PAP-1251: preserve all v1 observations while admitting truthful version-2
-- fallback with revision zero only. No phantom published config or renderer ACK.
-- New table is built and copied before the original is replaced.
CREATE TABLE pinoria_tv_runtime_observations_v2 (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES display_runtime_sessions(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  display_id TEXT NOT NULL REFERENCES display_definitions(id) ON DELETE RESTRICT,
  device_id TEXT NOT NULL REFERENCES display_devices(id) ON DELETE RESTRICT,
  build_digest TEXT NOT NULL CHECK (length(build_digest)=64 AND build_digest NOT GLOB '*[^0-9a-f]*'),
  config_source TEXT NOT NULL CHECK (config_source IN ('PUBLISHED','FALLBACK')),
  applied_config_revision INTEGER NOT NULL CHECK (
    (config_source='PUBLISHED' AND applied_config_revision>0)
    OR (config_source='FALLBACK' AND applied_config_revision=0)
  ),
  asset_status TEXT NOT NULL CHECK (asset_status IN ('READY','DEGRADED','UNKNOWN')),
  received_at TEXT NOT NULL
);
INSERT INTO pinoria_tv_runtime_observations_v2
  (session_id,center_id,display_id,device_id,build_digest,config_source,applied_config_revision,asset_status,received_at)
SELECT session_id,center_id,display_id,device_id,build_digest,'PUBLISHED',applied_config_revision,asset_status,received_at
FROM pinoria_tv_runtime_observations;
DROP TABLE pinoria_tv_runtime_observations;
ALTER TABLE pinoria_tv_runtime_observations_v2 RENAME TO pinoria_tv_runtime_observations;
CREATE INDEX idx_pinoria_tv_runtime_observations_center_fresh
  ON pinoria_tv_runtime_observations(center_id,received_at DESC);
CREATE TRIGGER pinoria_tv_runtime_observation_identity_immutable
BEFORE UPDATE OF session_id,center_id,display_id,device_id ON pinoria_tv_runtime_observations
BEGIN SELECT RAISE(ABORT,'PINORIA_TV_OBSERVATION_IDENTITY_IMMUTABLE'); END;
