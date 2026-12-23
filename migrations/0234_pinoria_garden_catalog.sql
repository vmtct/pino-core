-- PAP-2945 Sky Garden HO. Immutable editorial history. The latest published head
-- remains available while the next revision is being drafted.
CREATE TABLE pinoria_garden_catalog_log(
 id TEXT PRIMARY KEY,
 item_id TEXT NOT NULL REFERENCES pinoria_garden_items(id),
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 status TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','RETIRED')),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 config TEXT NOT NULL CHECK(json_valid(config) AND json_type(config)='object'),
 actor_id TEXT NOT NULL REFERENCES access_users(id),
 request_key TEXT NOT NULL CHECK(length(trim(request_key)) BETWEEN 1 AND 160),
 fingerprint TEXT NOT NULL,
 at_utc TEXT NOT NULL,
 UNIQUE(actor_id,request_key), UNIQUE(item_id,version)
);
CREATE TRIGGER garden_catalog_validate BEFORE INSERT ON pinoria_garden_catalog_log
BEGIN
 SELECT RAISE(ABORT,'GARDEN_CATALOG_STALE') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM pinoria_garden_catalog_log WHERE item_id=NEW.item_id),0);
 SELECT RAISE(ABORT,'GARDEN_CATALOG_STATE') WHERE NEW.status<>'DRAFT' AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_catalog_log WHERE item_id=NEW.item_id AND version=NEW.version-1
 AND name=NEW.name AND config=NEW.config AND (status='DRAFT' OR (status='PUBLISHED' AND NEW.status='RETIRED')));
 SELECT RAISE(ABORT,'GARDEN_CROP_REQUIRED') WHERE NEW.status='PUBLISHED'
 AND EXISTS(SELECT 1 FROM pinoria_garden_items WHERE id=NEW.item_id AND kind='SEED')
 AND NOT EXISTS(SELECT 1 FROM pinoria_garden_item_heads h JOIN pinoria_garden_items i ON i.id=h.item_id
 WHERE h.enabled=1 AND i.kind IN ('CROP','MATERIAL') AND i.id=json_extract(NEW.config,'$.crop'));
 SELECT RAISE(ABORT,'GARDEN_CROP_IN_USE') WHERE NEW.status='RETIRED' AND EXISTS(
 SELECT 1 FROM pinoria_garden_item_heads h JOIN pinoria_garden_item_revisions r ON r.item_id=h.item_id AND r.revision=h.revision
 JOIN pinoria_garden_items i ON i.id=h.item_id WHERE i.kind='SEED' AND h.enabled=1 AND json_extract(r.config_json,'$.crop')=NEW.item_id);
END;
CREATE TRIGGER garden_catalog_apply AFTER INSERT ON pinoria_garden_catalog_log
BEGIN
 INSERT INTO pinoria_garden_item_revisions(item_id,revision,display_name,config_json,published_by,published_at)
 SELECT NEW.item_id,NEW.version,NEW.name,NEW.config,NEW.actor_id,NEW.at_utc WHERE NEW.status='PUBLISHED';
 INSERT INTO pinoria_garden_item_heads(item_id,revision,enabled)
 SELECT NEW.item_id,NEW.version,1 WHERE NEW.status='PUBLISHED'
 ON CONFLICT(item_id) DO UPDATE SET revision=excluded.revision,enabled=1;
 UPDATE pinoria_garden_item_heads SET enabled=0 WHERE item_id=NEW.item_id AND NEW.status='RETIRED';
END;
CREATE TRIGGER garden_catalog_keep BEFORE DELETE ON pinoria_garden_catalog_log BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TRIGGER garden_catalog_freeze BEFORE UPDATE ON pinoria_garden_catalog_log BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
