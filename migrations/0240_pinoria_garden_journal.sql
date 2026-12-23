-- PAP-2953 Sky Garden. Seasons reflect receipt time; no inferred season at growth.
CREATE TABLE pinoria_garden_journal(
 action_id TEXT NOT NULL REFERENCES pinoria_garden_actions(id),
 center_id TEXT NOT NULL REFERENCES centers(id),
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id),
 item_id TEXT NOT NULL REFERENCES pinoria_garden_items(id),
 season_id TEXT REFERENCES pinoria_garden_events(id),
 discovered_ms INTEGER NOT NULL,
 PRIMARY KEY(action_id,item_id)
);
CREATE INDEX garden_journal_scope ON pinoria_garden_journal(center_id,self_id,item_id,discovered_ms);
CREATE INDEX garden_journal_season_lookup ON pinoria_garden_events(center_id,start_ms,end_ms) WHERE kind='SEASON';
CREATE VIEW pinoria_garden_journal_sources AS
 SELECT a.id AS action_id,a.center_id,a.self_id,i.id AS item_id,
  (SELECT e.id FROM pinoria_garden_events e WHERE e.center_id=a.center_id AND e.kind='SEASON'
   AND e.start_ms<=a.at_ms AND a.at_ms<e.end_ms ORDER BY e.version DESC LIMIT 1) AS season_id,
  a.at_ms AS discovered_ms
 FROM pinoria_garden_actions a
 JOIN json_each(a.outcomes) o
 JOIN pinoria_garden_items i ON i.id=json_extract(o.value,'$.crop') AND i.kind IN ('CROP','MATERIAL')
 WHERE json_type(o.value,'$.quantity')='integer' AND json_extract(o.value,'$.quantity')>0;
INSERT INTO pinoria_garden_journal
 SELECT DISTINCT action_id,center_id,self_id,item_id,season_id,discovered_ms FROM pinoria_garden_journal_sources;
CREATE TRIGGER garden_journal_capture AFTER INSERT ON pinoria_garden_actions
BEGIN
 INSERT INTO pinoria_garden_journal
 SELECT DISTINCT action_id,center_id,self_id,item_id,season_id,discovered_ms
 FROM pinoria_garden_journal_sources WHERE action_id=NEW.id;
END;
CREATE TRIGGER garden_journal_keep BEFORE DELETE ON pinoria_garden_journal
BEGIN SELECT RAISE(ABORT,'GARDEN_JOURNAL_IMMUTABLE'); END;
CREATE TRIGGER garden_journal_freeze BEFORE UPDATE ON pinoria_garden_journal
BEGIN SELECT RAISE(ABORT,'GARDEN_JOURNAL_IMMUTABLE'); END;
