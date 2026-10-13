-- PAP-549 / PNR-WORLD: relax definition-only editor completeness without touching WorldInstance physics.
-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = OFF;
PRAGMA legacy_alter_table = ON;

-- World display name is editable presentation metadata, not canonical identity.
-- Keep world_key, type, actor/time provenance, versioning and structural JSON constraints strict.
CREATE TABLE pinoria_worlds_v0110 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  world_key TEXT NOT NULL UNIQUE CHECK(length(trim(world_key)) BETWEEN 1 AND 100 AND world_key=lower(world_key)),
  display_name TEXT NOT NULL DEFAULT '' CHECK(length(trim(display_name))<=140),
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
INSERT INTO pinoria_worlds_v0110
SELECT id,world_key,display_name,description_text,world_type,thumbnail_asset_key,metadata_json,status,created_by_user_id,created_at,updated_at,last_write_token,version
FROM pinoria_worlds;
DROP TABLE pinoria_worlds;
ALTER TABLE pinoria_worlds_v0110 RENAME TO pinoria_worlds;

-- Scene display name is also presentation metadata. Renderer-bound structural fields remain strict:
-- canvas dimensions, base PNG identity and the required Character render slot are unchanged.
CREATE TABLE pinoria_world_scenes_v0110 (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  world_id TEXT NOT NULL REFERENCES pinoria_worlds(id) ON DELETE CASCADE,
  character_layer_id TEXT NOT NULL CHECK(character_layer_id=id),
  scene_key TEXT NOT NULL CHECK(length(trim(scene_key)) BETWEEN 1 AND 100 AND scene_key=lower(scene_key)),
  display_name TEXT NOT NULL DEFAULT '' CHECK(length(trim(display_name))<=140),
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
INSERT INTO pinoria_world_scenes_v0110
SELECT id,world_id,character_layer_id,scene_key,display_name,description_text,sort_order,status,canvas_width,canvas_height,base_asset_key,metadata_json,created_at,updated_at,last_write_token,version
FROM pinoria_world_scenes;
DROP TABLE pinoria_world_scenes;
ALTER TABLE pinoria_world_scenes_v0110 RENAME TO pinoria_world_scenes;
CREATE INDEX idx_pinoria_world_scenes_world ON pinoria_world_scenes(world_id,sort_order,id);

PRAGMA legacy_alter_table = OFF;
PRAGMA foreign_keys = ON;
