-- PNR-WARD/F0-CATALOG: move wearable-definition authority to Wardrobe while preserving Wish history.
-- Keep LF line endings for remote D1 compatibility.

ALTER TABLE pinoria_wearable_items ADD COLUMN description_text TEXT NOT NULL DEFAULT '';
ALTER TABLE pinoria_wearable_items ADD COLUMN collection_key TEXT;
ALTER TABLE pinoria_wearable_items ADD COLUMN season_key TEXT;
ALTER TABLE pinoria_wearable_items ADD COLUMN gender TEXT NOT NULL DEFAULT 'ALL'
  CHECK(gender IN ('ALL','FEMALE','MALE'));
ALTER TABLE pinoria_wearable_items ADD COLUMN rarity_stars INTEGER NOT NULL DEFAULT 1
  CHECK(rarity_stars BETWEEN 1 AND 5);
ALTER TABLE pinoria_wearable_items ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'
  CHECK(json_valid(tags_json) AND json_type(tags_json)='array');
ALTER TABLE pinoria_wearable_items ADD COLUMN default_variant_id TEXT;

UPDATE pinoria_wearable_items
SET rarity_stars = CASE rarity WHEN 'MYTHIC' THEN 5 WHEN 'RARE' THEN 3 ELSE 1 END
WHERE rarity_stars = 1;

ALTER TABLE pinoria_wearable_variants ADD COLUMN render_mode TEXT NOT NULL DEFAULT 'LAYER'
  CHECK(render_mode IN ('LAYER','STANDALONE','WEBM'));
ALTER TABLE pinoria_wearable_variants ADD COLUMN asset_key TEXT;
ALTER TABLE pinoria_wearable_variants ADD COLUMN poster_asset_key TEXT;
ALTER TABLE pinoria_wearable_variants ADD COLUMN render_metadata_json TEXT NOT NULL DEFAULT '{}'
  CHECK(json_valid(render_metadata_json));
ALTER TABLE pinoria_wearable_variants ADD COLUMN asset_revision TEXT;
ALTER TABLE pinoria_wearable_variants ADD COLUMN asset_checksum TEXT;

UPDATE pinoria_wearable_variants
SET render_mode = CASE
      WHEN json_extract(metadata_json,'$.webmAssetKey') IS NOT NULL THEN 'WEBM'
      WHEN json_extract(metadata_json,'$.standaloneAssetKey') IS NOT NULL THEN 'STANDALONE'
      ELSE 'LAYER'
    END,
    asset_key = COALESCE(
      json_extract(metadata_json,'$.webmAssetKey'),
      json_extract(metadata_json,'$.standaloneAssetKey'),
      json_extract(metadata_json,'$.layerAssetKey'),
      json_extract(metadata_json,'$.assetKey')
    ),
    poster_asset_key = json_extract(metadata_json,'$.posterAssetKey'),
    render_metadata_json = COALESCE(json_extract(metadata_json,'$.render'), '{}'),
    asset_revision = json_extract(metadata_json,'$.assetRevision'),
    asset_checksum = json_extract(metadata_json,'$.assetChecksum');

CREATE INDEX idx_pinoria_wearable_items_catalog
  ON pinoria_wearable_items(status,slot,gender,rarity_stars,display_name);
CREATE INDEX idx_pinoria_wearable_variants_parent_status
  ON pinoria_wearable_variants(wearable_id,status,display_name);
CREATE TRIGGER pinoria_ward_item_default_variant_guard
BEFORE UPDATE OF default_variant_id ON pinoria_wearable_items
WHEN NEW.default_variant_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM pinoria_wearable_variants v
  WHERE v.id=NEW.default_variant_id AND v.wearable_id=NEW.id
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_DEFAULT_VARIANT_INVALID'); END;

CREATE TRIGGER pinoria_ward_variant_publish_guard
BEFORE UPDATE OF status,render_mode,asset_key,poster_asset_key,metadata_json ON pinoria_wearable_variants
WHEN NEW.status='ACTIVE' AND (
  COALESCE(NULLIF(trim(NEW.asset_key),''),
    json_extract(NEW.metadata_json,'$.webmAssetKey'),
    json_extract(NEW.metadata_json,'$.standaloneAssetKey'),
    json_extract(NEW.metadata_json,'$.layerAssetKey'),
    json_extract(NEW.metadata_json,'$.assetKey')) IS NULL
  OR (NEW.render_mode='WEBM' AND COALESCE(NULLIF(trim(NEW.poster_asset_key),''),json_extract(NEW.metadata_json,'$.posterAssetKey')) IS NULL)
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_RENDER_INVALID'); END;

CREATE TRIGGER pinoria_ward_variant_insert_publish_guard
BEFORE INSERT ON pinoria_wearable_variants
WHEN NEW.status='ACTIVE' AND COALESCE(NULLIF(trim(NEW.asset_key),''),json_extract(NEW.metadata_json,'$.layerAssetKey')) IS NULL
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_RENDER_INVALID'); END;
CREATE TABLE pinoria_ward_catalog_lifecycle_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND lower(id)=id AND substr(id,15,1)='7'),
  subject_type TEXT NOT NULL CHECK(subject_type IN ('ITEM','VARIANT')),
  subject_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action='EDIT'),
  expected_version INTEGER NOT NULL CHECK(expected_version>0),
  created_at TEXT NOT NULL
);

CREATE TRIGGER pinoria_ward_catalog_lifecycle_guard
BEFORE INSERT ON pinoria_ward_catalog_lifecycle_events
WHEN NOT (
  (NEW.subject_type='ITEM' AND EXISTS(SELECT 1 FROM pinoria_wearable_items x WHERE x.id=NEW.subject_id AND x.version=NEW.expected_version AND x.status<>'ARCHIVED')) OR
  (NEW.subject_type='VARIANT' AND EXISTS(SELECT 1 FROM pinoria_wearable_variants x WHERE x.id=NEW.subject_id AND x.version=NEW.expected_version AND x.status<>'ARCHIVED'))
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_STALE_OR_ARCHIVED'); END;

CREATE TRIGGER pinoria_ward_catalog_lifecycle_update_guard
BEFORE UPDATE ON pinoria_ward_catalog_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_LIFECYCLE_IMMUTABLE'); END;
CREATE TRIGGER pinoria_ward_catalog_lifecycle_delete_guard
BEFORE DELETE ON pinoria_ward_catalog_lifecycle_events
BEGIN SELECT RAISE(ABORT,'PINORIA_WARD_CATALOG_LIFECYCLE_IMMUTABLE'); END;
-- WISH chooses distribution pools; WARD rarityStars is descriptive and must not drive drop math.
DROP TRIGGER pinoria_wish_pool_rarity_guard;
CREATE TRIGGER pinoria_wish_pool_catalog_guard
BEFORE INSERT ON pinoria_wish_banner_pool_entries
WHEN NOT EXISTS(
  SELECT 1 FROM pinoria_wearable_items w
  WHERE w.id=NEW.wearable_id AND w.status='ACTIVE'
)
BEGIN SELECT RAISE(ABORT,'PINORIA_WARDROBE_CATALOG_UNAVAILABLE'); END;
