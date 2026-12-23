-- PAP-2952 Sky Garden / PAP-2953 Legacy. Private BO archive.
CREATE TABLE pinoria_garden_legacy (
 center_id TEXT NOT NULL REFERENCES centers(id),
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id),
 season_id TEXT NOT NULL REFERENCES pinoria_garden_events(id),
 captured_ms INTEGER NOT NULL CHECK(typeof(captured_ms)='integer'),
 actor_id TEXT NOT NULL REFERENCES access_users(id),
 scene TEXT NOT NULL CHECK(json_valid(scene)),
 PRIMARY KEY(center_id,self_id,season_id)
);
CREATE TRIGGER garden_legacy_scope BEFORE INSERT ON pinoria_garden_legacy BEGIN
 SELECT RAISE(ABORT,'GARDEN_LEGACY_SEASON') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_garden_events e WHERE e.id=NEW.season_id AND e.center_id=NEW.center_id
 AND e.kind='SEASON' AND NEW.captured_ms>=e.start_ms);
END;
CREATE TRIGGER garden_legacy_freeze BEFORE UPDATE ON pinoria_garden_legacy BEGIN
 SELECT RAISE(ABORT,'GARDEN_LEGACY_FROZEN');
END;
CREATE TRIGGER garden_legacy_keep BEFORE DELETE ON pinoria_garden_legacy BEGIN
 SELECT RAISE(ABORT,'GARDEN_LEGACY_FROZEN');
END;
