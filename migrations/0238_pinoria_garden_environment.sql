-- PAP-2951 Sky Garden. Append-only Center event timeline, no timer jobs.
CREATE TABLE pinoria_garden_events(
 id TEXT PRIMARY KEY, center_id TEXT NOT NULL REFERENCES centers(id),
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 kind TEXT NOT NULL CHECK(kind IN ('SEASON','WEATHER','ENCOUNTER','STOP')),
 root_id TEXT, revision INTEGER, season_id TEXT NOT NULL,
 start_ms INTEGER NOT NULL CHECK(typeof(start_ms)='integer'),
 end_ms INTEGER, replaces TEXT REFERENCES pinoria_garden_events(id),
 actor_id TEXT NOT NULL REFERENCES access_users(id), request_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL, created_ms INTEGER NOT NULL CHECK(created_ms<=start_ms),
 UNIQUE(center_id,version), UNIQUE(center_id,actor_id,request_key), UNIQUE(replaces),
 FOREIGN KEY(root_id,revision) REFERENCES pinoria_garden_root_versions(root_id,version),
 CHECK((kind='STOP' AND replaces IS NOT NULL AND root_id IS NULL AND revision IS NULL AND end_ms IS NULL)
 OR (kind<>'STOP' AND root_id IS NOT NULL AND revision IS NOT NULL AND typeof(end_ms)='integer' AND end_ms>start_ms))
);
CREATE TRIGGER garden_event_admit BEFORE INSERT ON pinoria_garden_events
BEGIN
 SELECT RAISE(ABORT,'GARDEN_CENTER') WHERE NOT EXISTS(SELECT 1 FROM centers WHERE id=NEW.center_id AND status='active');
 SELECT RAISE(ABORT,'GARDEN_EVENT_STALE') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM pinoria_garden_events WHERE center_id=NEW.center_id),0);
 SELECT RAISE(ABORT,'GARDEN_EVENT_ROOT') WHERE NEW.kind<>'STOP' AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_published_roots WHERE root_id=NEW.root_id AND version=NEW.revision
 AND (kind=NEW.kind OR (kind='REGION' AND NEW.kind='SEASON')));
 SELECT RAISE(ABORT,'GARDEN_EVENT_TARGET') WHERE NEW.replaces IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_events e WHERE e.center_id=NEW.center_id AND e.id=NEW.replaces AND e.season_id=NEW.season_id
 AND e.start_ms<NEW.start_ms AND NEW.start_ms<e.end_ms AND ((e.kind='WEATHER' AND NEW.kind='WEATHER') OR (NEW.kind='STOP' AND e.kind IN ('WEATHER','ENCOUNTER'))));
END;
CREATE TRIGGER garden_event_keep BEFORE DELETE ON pinoria_garden_events BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TRIGGER garden_event_freeze BEFORE UPDATE ON pinoria_garden_events BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
