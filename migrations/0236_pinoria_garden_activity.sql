-- PAP-2946 Sky Garden. Manual Center windows pin published HO activity revisions.
CREATE TABLE pinoria_garden_windows(
 id TEXT PRIMARY KEY,
 center_id TEXT NOT NULL REFERENCES centers(id),
 root_id TEXT NOT NULL,
 revision INTEGER NOT NULL,
 version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 start_ms INTEGER NOT NULL CHECK(typeof(start_ms)='integer'),
 end_ms INTEGER CHECK(end_ms IS NULL OR (typeof(end_ms)='integer' AND end_ms>start_ms)),
 actor_id TEXT NOT NULL REFERENCES access_users(id),
 request_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 UNIQUE(center_id,root_id,version), UNIQUE(actor_id,request_key),
 FOREIGN KEY(root_id,revision) REFERENCES pinoria_garden_root_versions(root_id,version)
);
CREATE TRIGGER garden_window_guard BEFORE INSERT ON pinoria_garden_windows
BEGIN
 SELECT RAISE(ABORT,'GARDEN_CENTER') WHERE NOT EXISTS(SELECT 1 FROM centers WHERE id=NEW.center_id AND status='active');
 SELECT RAISE(ABORT,'GARDEN_STALE_WINDOW') WHERE NEW.version<>1+COALESCE((SELECT MAX(version) FROM pinoria_garden_windows WHERE center_id=NEW.center_id AND root_id=NEW.root_id),0);
 SELECT RAISE(ABORT,'GARDEN_ACTIVITY_REQUIRED') WHERE NEW.enabled=1 AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_published_roots WHERE kind='ACTIVITY' AND root_id=NEW.root_id AND version=NEW.revision);
 SELECT RAISE(ABORT,'GARDEN_WINDOW_CLOSED') WHERE NEW.enabled=0 AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_windows WHERE center_id=NEW.center_id AND root_id=NEW.root_id AND version=NEW.version-1 AND revision=NEW.revision AND enabled=1);
END;
CREATE TRIGGER garden_windows_keep BEFORE DELETE ON pinoria_garden_windows BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TRIGGER garden_windows_freeze BEFORE UPDATE ON pinoria_garden_windows BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
ALTER TABLE pinoria_garden_actions ADD COLUMN window_id TEXT REFERENCES pinoria_garden_windows(id);
ALTER TABLE pinoria_garden_actions ADD COLUMN action_kind TEXT;
CREATE TRIGGER garden_current_activity BEFORE INSERT ON pinoria_garden_actions
BEGIN
 SELECT RAISE(ABORT,'GARDEN_ACTIVITY_DENIED') WHERE NEW.action_kind IS NULL OR
 (NEW.action_kind NOT IN ('lock','arrival') AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_windows w JOIN pinoria_garden_root_versions r ON r.root_id=w.root_id AND r.version=w.revision
 JOIN json_each(r.config,'$.actions') a ON a.value=NEW.action_kind
 WHERE w.id=NEW.window_id AND w.center_id=NEW.center_id AND w.enabled=1 AND w.start_ms<=NEW.at_ms
 AND (w.end_ms IS NULL OR NEW.at_ms<w.end_ms)
 AND EXISTS(SELECT 1 FROM pinoria_garden_published_roots p WHERE p.root_id=w.root_id)
 AND NOT EXISTS(SELECT 1 FROM pinoria_garden_windows n WHERE n.center_id=w.center_id AND n.root_id=w.root_id AND n.version>w.version)));
END;
