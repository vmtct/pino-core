-- PNR-WORLD V1: manual-first Pinoria World definitions, layered Scenes, and learner WorldInstances.
-- Character is a mandatory dynamic Scene layer; progression/business-policy automation intentionally absent.
PRAGMA foreign_keys = ON;

CREATE TABLE pinoria_worlds (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  world_key TEXT NOT NULL UNIQUE CHECK(length(trim(world_key)) BETWEEN 1 AND 100 AND world_key=lower(world_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  description_text TEXT NOT NULL DEFAULT '' CHECK(length(description_text)<=2000),
  world_type TEXT NOT NULL CHECK(world_type IN ('CORE','SUMMER','SPECIAL','OTHER')),
  thumbnail_asset_key TEXT CHECK(thumbnail_asset_key IS NULL OR length(trim(thumbnail_asset_key)) BETWEEN 1 AND 500),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','ACTIVE','ARCHIVED')),
  created_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_write_token TEXT CHECK(last_write_token IS NULL OR length(last_write_token)=36),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
);

CREATE TABLE pinoria_world_scenes (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  world_id TEXT NOT NULL REFERENCES pinoria_worlds(id) ON DELETE CASCADE,
  character_layer_id TEXT NOT NULL CHECK(character_layer_id=id),
  scene_key TEXT NOT NULL CHECK(length(trim(scene_key)) BETWEEN 1 AND 100 AND scene_key=lower(scene_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  description_text TEXT NOT NULL DEFAULT '' CHECK(length(description_text)<=2000),
  sort_order INTEGER NOT NULL CHECK(sort_order>=0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','DISABLED')),
  canvas_width INTEGER NOT NULL CHECK(canvas_width BETWEEN 320 AND 8192),
  canvas_height INTEGER NOT NULL CHECK(canvas_height BETWEEN 320 AND 8192),
  base_asset_key TEXT NOT NULL CHECK(length(trim(base_asset_key)) BETWEEN 1 AND 500),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_write_token TEXT CHECK(last_write_token IS NULL OR length(last_write_token)=36),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(world_id,scene_key),
  UNIQUE(world_id,sort_order),
  FOREIGN KEY(character_layer_id) REFERENCES pinoria_world_scene_layers(id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX idx_pinoria_world_scenes_world ON pinoria_world_scenes(world_id,sort_order,id);

CREATE TABLE pinoria_world_scene_layers (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  scene_id TEXT NOT NULL REFERENCES pinoria_world_scenes(id) ON DELETE CASCADE,
  layer_key TEXT NOT NULL CHECK(length(trim(layer_key)) BETWEEN 1 AND 100 AND layer_key=lower(layer_key)),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 140),
  layer_kind TEXT NOT NULL CHECK(layer_kind IN ('MEDIA','CHARACTER')),
  media_type TEXT CHECK(media_type IS NULL OR media_type IN ('PNG','WEBM')),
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
CREATE UNIQUE INDEX idx_pinoria_world_scene_one_character
  ON pinoria_world_scene_layers(scene_id) WHERE layer_kind='CHARACTER';
CREATE INDEX idx_pinoria_world_scene_layers_order
  ON pinoria_world_scene_layers(scene_id,z_index,id);
CREATE TRIGGER pinoria_world_character_layer_delete_guard
BEFORE DELETE ON pinoria_world_scene_layers WHEN OLD.layer_kind='CHARACTER'
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_CHARACTER_LAYER_REQUIRED'); END;
CREATE TRIGGER pinoria_world_character_layer_insert_guard
BEFORE INSERT ON pinoria_world_scene_layers
WHEN (NEW.layer_kind='CHARACTER' AND (NEW.id<>NEW.scene_id OR NEW.layer_key<>'character'))
  OR (NEW.id=NEW.scene_id AND NEW.layer_kind<>'CHARACTER')
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_CHARACTER_LAYER_REQUIRED'); END;
CREATE TRIGGER pinoria_world_character_layer_identity_guard
BEFORE UPDATE OF id,scene_id,layer_key,layer_kind,media_type,asset_key,poster_asset_key,anchor,enabled ON pinoria_world_scene_layers
WHEN OLD.layer_kind='CHARACTER' AND (
  NEW.id<>OLD.id OR NEW.scene_id<>OLD.scene_id OR NEW.layer_key<>'character' OR
  NEW.layer_kind<>'CHARACTER' OR NEW.media_type IS NOT NULL OR NEW.asset_key IS NOT NULL OR NEW.poster_asset_key IS NOT NULL OR NEW.anchor<>'BOTTOM_CENTER' OR NEW.enabled<>1
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_CHARACTER_LAYER_REQUIRED'); END;

CREATE TABLE pinoria_world_write_assertions (
  write_token TEXT PRIMARY KEY NOT NULL CHECK(length(write_token)=36),
  subject_kind TEXT NOT NULL CHECK(subject_kind IN ('WORLD','SCENE','LAYER','WORLD_DELETE','SCENE_DELETE','LAYER_DELETE','INSTANCE_ACTIVE','INSTANCE_REVOKE','INSTANCE_REACTIVATE')),
  subject_id TEXT NOT NULL,
  expected_version INTEGER NOT NULL CHECK(expected_version>0)
);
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

CREATE TABLE pinoria_world_instances (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  student_profile_id TEXT NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  world_id TEXT NOT NULL REFERENCES pinoria_worlds(id) ON DELETE RESTRICT,
  display_label TEXT NOT NULL CHECK(length(trim(display_label)) BETWEEN 1 AND 180),
  status TEXT NOT NULL DEFAULT 'INACTIVE' CHECK(status IN ('INACTIVE','LIVE','REVOKED')),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  granted_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK((status='REVOKED' AND revoked_at IS NOT NULL) OR (status<>'REVOKED' AND revoked_at IS NULL))
);
CREATE UNIQUE INDEX idx_pinoria_world_instance_one_live
  ON pinoria_world_instances(student_profile_id) WHERE status='LIVE';
CREATE INDEX idx_pinoria_world_instances_student
  ON pinoria_world_instances(student_profile_id,status,granted_at DESC,id);
CREATE INDEX idx_pinoria_world_instances_world
  ON pinoria_world_instances(world_id,status,id);

CREATE TABLE pinoria_world_instance_scene_states (
  world_instance_id TEXT NOT NULL REFERENCES pinoria_world_instances(id) ON DELETE CASCADE,
  scene_id TEXT NOT NULL REFERENCES pinoria_world_scenes(id) ON DELETE CASCADE,
  accessible INTEGER NOT NULL CHECK(accessible IN (0,1)),
  updated_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(world_instance_id,scene_id)
);
CREATE TRIGGER pinoria_world_instance_scene_membership_guard
BEFORE INSERT ON pinoria_world_instance_scene_states
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_world_instances wi JOIN pinoria_world_scenes s ON s.id=NEW.scene_id
  WHERE wi.id=NEW.world_instance_id AND wi.world_id=s.world_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_SCENE_INSTANCE_MISMATCH'); END;
CREATE TRIGGER pinoria_world_instance_scene_membership_update_guard
BEFORE UPDATE OF world_instance_id,scene_id ON pinoria_world_instance_scene_states
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_world_instances wi JOIN pinoria_world_scenes s ON s.id=NEW.scene_id
  WHERE wi.id=NEW.world_instance_id AND wi.world_id=s.world_id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_SCENE_INSTANCE_MISMATCH'); END;

CREATE TABLE pinoria_world_instance_layer_unlocks (
  world_instance_id TEXT NOT NULL REFERENCES pinoria_world_instances(id) ON DELETE CASCADE,
  layer_id TEXT NOT NULL REFERENCES pinoria_world_scene_layers(id) ON DELETE CASCADE,
  unlocked_by_user_id TEXT NOT NULL REFERENCES access_users(id) ON DELETE RESTRICT,
  unlocked_at TEXT NOT NULL,
  PRIMARY KEY(world_instance_id,layer_id)
);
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

-- Deleting a Scene is a Founder-only service operation. Cascaded Character deletion must be
-- allowed only when the parent Scene itself is being removed; SQLite invokes child DELETE
-- triggers during CASCADE, so replace the direct guard with a parent-presence-aware guard.
DROP TRIGGER pinoria_world_character_layer_delete_guard;
CREATE TRIGGER pinoria_world_character_layer_delete_guard
BEFORE DELETE ON pinoria_world_scene_layers
WHEN OLD.layer_kind='CHARACTER' AND EXISTS(SELECT 1 FROM pinoria_world_scenes s WHERE s.id=OLD.scene_id)
BEGIN SELECT RAISE(ABORT,'PINORIA_WORLD_CHARACTER_LAYER_REQUIRED'); END;
