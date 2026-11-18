-- PAP-2139 / PNR-WORLD: preserve all existing scene layer and learner unlock facts while adding GIF.

-- D1 runs this migration transactionally; scene's Character FK is initially deferred. Do not disable FK checks.

CREATE TABLE pinoria_world_0192_layer_copy AS SELECT * FROM pinoria_world_scene_layers;

CREATE TABLE pinoria_world_0192_unlock_copy AS SELECT * FROM pinoria_world_instance_layer_unlocks;

DROP TRIGGER pinoria_world_character_layer_delete_guard;

DROP TRIGGER pinoria_world_character_layer_identity_guard;

DROP TRIGGER pinoria_world_character_layer_insert_guard;

DROP TRIGGER pinoria_world_instance_layer_membership_guard;

DROP TRIGGER pinoria_world_write_assertion_guard;

DROP TABLE pinoria_world_instance_layer_unlocks;

DROP TABLE pinoria_world_scene_layers;

CREATE TABLE pinoria_world_scene_layers (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  scene_id TEXT NOT NULL REFERENCES pinoria_world_scenes(id) ON DELETE CASCADE,
  layer_key TEXT NOT NULL CHECK(length(trim(layer_key)) BETWEEN 1 AND 100 AND layer_key=lower(layer_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  layer_kind TEXT NOT NULL CHECK(layer_kind IN ('MEDIA','CHARACTER')),
  media_type TEXT CHECK(media_type IS NULL OR media_type IN ('PNG','WEBM','GIF')),
  asset_key TEXT CHECK(asset_key IS NULL OR length(trim(asset_key)) BETWEEN 1 AND 500),
  poster_asset_key TEXT CHECK(poster_asset_key IS NULL OR length(trim(poster_asset_key)) BETWEEN 1 AND 500),
  position_x REAL NOT NULL DEFAULT 0,
  position_y REAL NOT NULL DEFAULT 0,
  scale REAL NOT NULL DEFAULT 1 CHECK(scale>0 AND scale<=10),
  z_index INTEGER NOT NULL DEFAULT 20 CHECK(z_index BETWEEN -10000 AND 10000),
  anchor TEXT NOT NULL DEFAULT 'CENTER' CHECK(anchor IN ('CENTER','BOTTOM_CENTER')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_write_token TEXT CHECK(last_write_token IS NULL OR length(last_write_token)=36),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(scene_id,layer_key),
  CHECK(
    (layer_kind='CHARACTER' AND media_type IS NULL AND asset_key IS NULL AND poster_asset_key IS NULL AND anchor='BOTTOM_CENTER' AND enabled=1)
    OR
    (layer_kind='MEDIA' AND media_type IS NOT NULL AND asset_key IS NOT NULL)
  )
);

CREATE TABLE pinoria_world_instance_layer_unlocks (
  world_instance_id TEXT NOT NULL REFERENCES pinoria_world_instances(id) ON DELETE CASCADE,
  layer_id TEXT NOT NULL REFERENCES pinoria_world_scene_layers(id) ON DELETE CASCADE,
  unlocked_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  unlocked_at TEXT NOT NULL,
  PRIMARY KEY(world_instance_id,layer_id)
);

INSERT INTO pinoria_world_scene_layers SELECT * FROM pinoria_world_0192_layer_copy;

INSERT INTO pinoria_world_instance_layer_unlocks SELECT * FROM pinoria_world_0192_unlock_copy;

CREATE INDEX idx_pinoria_world_scene_layers_order
  ON pinoria_world_scene_layers(scene_id,z_index,id);

CREATE UNIQUE INDEX idx_pinoria_world_scene_one_character
  ON pinoria_world_scene_layers(scene_id) WHERE layer_kind='CHARACTER';

CREATE TRIGGER pinoria_world_character_layer_delete_guard
BEFORE DELETE ON pinoria_world_scene_layers
WHEN OLD.layer_kind='CHARACTER' AND EXISTS(SELECT 1 FROM pinoria_world_scenes s WHERE s.id=OLD.scene_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_CHARACTER_LAYER_REQUIRED'); END;

CREATE TRIGGER pinoria_world_character_layer_identity_guard
BEFORE UPDATE OF id,scene_id,layer_key,layer_kind,media_type,asset_key,poster_asset_key,anchor,enabled ON pinoria_world_scene_layers
WHEN OLD.layer_kind='CHARACTER' AND (
  NEW.id<>OLD.id OR NEW.scene_id<>OLD.scene_id OR NEW.layer_key<>'character' OR
  NEW.layer_kind<>'CHARACTER' OR NEW.media_type IS NOT NULL OR NEW.asset_key IS NOT NULL OR NEW.poster_asset_key IS NOT NULL OR NEW.anchor<>'BOTTOM_CENTER' OR NEW.enabled<>1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_CHARACTER_LAYER_REQUIRED'); END;

CREATE TRIGGER pinoria_world_character_layer_insert_guard
BEFORE INSERT ON pinoria_world_scene_layers
WHEN (NEW.layer_kind='CHARACTER' AND (NEW.id<>NEW.scene_id OR NEW.layer_key<>'character'))
  OR (NEW.id=NEW.scene_id AND NEW.layer_kind<>'CHARACTER')
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_CHARACTER_LAYER_REQUIRED'); END;

CREATE TRIGGER pinoria_world_instance_layer_membership_guard
BEFORE INSERT ON pinoria_world_instance_layer_unlocks
WHEN NOT EXISTS(
  SELECT 1
  FROM pinoria_world_instances wi
  JOIN pinoria_world_scene_layers l ON l.id=NEW.layer_id AND l.layer_kind='MEDIA'
  JOIN pinoria_world_scenes s ON s.id=l.scene_id AND s.world_id=wi.world_id
  WHERE wi.id=NEW.world_instance_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_LAYER_INSTANCE_MISMATCH'); END;

CREATE TRIGGER pinoria_world_write_assertion_guard
BEFORE INSERT ON pinoria_world_write_assertions
WHEN (NEW.subject_kind='WORLD' AND NOT EXISTS(SELECT 1 FROM pinoria_worlds WHERE id=NEW.subject_id AND version=NEW.expected_version AND last_write_token=NEW.write_token))
  OR (NEW.subject_kind='SCENE' AND NOT EXISTS(SELECT 1 FROM pinoria_world_scenes WHERE id=NEW.subject_id AND version=NEW.expected_version AND last_write_token=NEW.write_token))
  OR (NEW.subject_kind='LAYER' AND NOT EXISTS(SELECT 1 FROM pinoria_world_scene_layers WHERE id=NEW.subject_id AND version=NEW.expected_version AND last_write_token=NEW.write_token))
  OR (NEW.subject_kind='WORLD_DELETE' AND NOT EXISTS(SELECT 1 FROM pinoria_worlds WHERE id=NEW.subject_id AND version=NEW.expected_version))
  OR (NEW.subject_kind='SCENE_DELETE' AND NOT EXISTS(SELECT 1 FROM pinoria_world_scenes WHERE id=NEW.subject_id AND version=NEW.expected_version))
  OR (NEW.subject_kind='LAYER_DELETE' AND NOT EXISTS(SELECT 1 FROM pinoria_world_scene_layers WHERE id=NEW.subject_id AND version=NEW.expected_version))
  OR (NEW.subject_kind='INSTANCE_ACTIVE' AND NOT EXISTS(SELECT 1 FROM pinoria_world_instances WHERE id=NEW.subject_id AND version=NEW.expected_version AND status<>'REVOKED'))
  OR (NEW.subject_kind='INSTANCE_REVOKE' AND NOT EXISTS(SELECT 1 FROM pinoria_world_instances WHERE id=NEW.subject_id AND version=NEW.expected_version AND status<>'REVOKED'))
  OR (NEW.subject_kind='INSTANCE_REACTIVATE' AND NOT EXISTS(SELECT 1 FROM pinoria_world_instances WHERE id=NEW.subject_id AND version=NEW.expected_version AND status='REVOKED'))
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_STALE'); END;

DROP TABLE pinoria_world_0192_layer_copy;

DROP TABLE pinoria_world_0192_unlock_copy;

CREATE TABLE pinoria_world_scene_save_receipts (
 key_hash TEXT PRIMARY KEY NOT NULL CHECK(length(key_hash)=64),
 request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
 scene_id TEXT NOT NULL CHECK(length(scene_id)=36 AND lower(scene_id)=scene_id AND substr(scene_id,15,1)='7'),
 actor_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 created_at TEXT NOT NULL
);
