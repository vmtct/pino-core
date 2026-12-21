-- PAP-2944 Sky Garden. Each receipt freezes the bounded twenty-slot projection.
CREATE TABLE pinoria_garden_actions(
 id TEXT PRIMARY KEY,
 world_id TEXT NOT NULL REFERENCES pinoria_garden_instances(world_instance_id),
 self_id TEXT NOT NULL REFERENCES pinoria_selfs(id),
 center_id TEXT NOT NULL REFERENCES centers(id),
 actor_id TEXT NOT NULL REFERENCES access_users(id),
 operation_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 expected INTEGER NOT NULL CHECK(expected>0),
 at_ms INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(json_valid(state)),
 deltas TEXT NOT NULL CHECK(json_valid(deltas)),
 outcomes TEXT NOT NULL CHECK(json_valid(outcomes)),
 UNIQUE(world_id,expected), UNIQUE(self_id,operation_key)
);
CREATE TRIGGER garden_actions_scope BEFORE INSERT ON pinoria_garden_actions
BEGIN
 SELECT RAISE(ABORT,'GARDEN_STALE') WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_garden_instances g JOIN pinoria_world_instances w ON w.id=g.world_instance_id
 JOIN pinoria_garden_templates t ON t.world_id=w.world_id AND t.status='ACTIVE'
 WHERE g.world_instance_id=NEW.world_id AND g.self_id=NEW.self_id AND g.version=NEW.expected AND w.status='LIVE');
 SELECT RAISE(ABORT,'GARDEN_CAPACITY') WHERE EXISTS(
 SELECT 1 FROM json_each(NEW.state,'$.plants') p WHERE NOT EXISTS(
 SELECT 1 FROM pinoria_garden_capacity c WHERE c.world_instance_id=NEW.world_id AND c.slot>0 AND c.lane||'.'||c.slot=p.key));
 SELECT RAISE(ABORT,'GARDEN_REVISION') WHERE EXISTS(
 SELECT 1 FROM json_each(NEW.deltas) d WHERE d.value<0 AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_item_heads h WHERE h.item_id=d.key AND h.enabled=1 AND h.revision=json_extract(NEW.state,'$.seedRevision')));
END;
CREATE TRIGGER garden_actions_commit AFTER INSERT ON pinoria_garden_actions
BEGIN
 UPDATE pinoria_garden_inventory SET quantity=quantity-1,version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ',NEW.at_ms/1000.0,'unixepoch')
 WHERE self_id=NEW.self_id AND item_id IN (SELECT key FROM json_each(NEW.deltas) WHERE value=-1);
 SELECT RAISE(ABORT,'GARDEN_NO_SEED') WHERE EXISTS(SELECT 1 FROM json_each(NEW.deltas) d WHERE d.value<0 AND NOT EXISTS(
 SELECT 1 FROM pinoria_garden_inventory i WHERE i.self_id=NEW.self_id AND i.item_id=d.key));
 INSERT INTO pinoria_garden_inventory(self_id,item_id,quantity,version,updated_at)
 SELECT NEW.self_id,key,value,1,strftime('%Y-%m-%dT%H:%M:%fZ',NEW.at_ms/1000.0,'unixepoch') FROM json_each(NEW.deltas) WHERE value>0
 ON CONFLICT(self_id,item_id) DO UPDATE SET quantity=quantity+excluded.quantity,version=version+1,updated_at=excluded.updated_at;
 UPDATE pinoria_garden_instances SET version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ',NEW.at_ms/1000.0,'unixepoch') WHERE world_instance_id=NEW.world_id;
END;
CREATE TRIGGER garden_actions_immutable BEFORE UPDATE ON pinoria_garden_actions BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
CREATE TRIGGER garden_actions_keep BEFORE DELETE ON pinoria_garden_actions BEGIN SELECT RAISE(ABORT,'GARDEN_IMMUTABLE'); END;
